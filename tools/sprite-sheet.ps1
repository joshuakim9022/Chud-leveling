<#
  CHUD Leveling: turn a green-screen sprite sheet into a Phaser texture atlas.

  What it does, in order:
    1. Chroma key: every pixel gets an alpha from how green it is (g minus max(r,b)), so the bright
       background, the darker green ground shadows and the JPEG-blended edges all drop out. Kept pixels
       are despilled (green clamped to max(r,b)) so no green fringe survives.
    2. Specks (tiny islands left by JPEG noise) are removed.
    3. Slicing: the sheet is a Cols x Rows grid. Each connected blob of foreground is assigned to the grid
       cell that contains its centre, so slash/flame effects that cross a cell edge stay with their frame.
    4. Foot anchor: the green ground shadow under each figure is found before it is keyed out; the centre
       of that ellipse is the foot point. Every frame shares one logical frame size with the foot point at
       the same place, so idle/run/attack frames never jitter when the animation switches.
    5. Atlas: frames are trimmed, scaled, shelf-packed into one PNG, and described in Phaser's JSON-hash
       format (trimmed frames + spriteSourceSize + an `anchor` pivot that Phaser applies automatically).

  Usage (from the repo root):
    powershell -ExecutionPolicy Bypass -File tools\sprite-sheet.ps1 -In art-src\hero-sheet.jpg -Cols 6 -Rows 3 `
      -Prefix hero -Scale 0.42 -Out assets\atlas\hero
    # only some columns of a shared sheet (the towers sheet holds two characters side by side):
    ... -In art-src\towers-sheet.jpg -Cols 6 -Rows 3 -ColFrom 0 -ColTo 2 -Prefix t1 -Out assets\atlas\tower1
    # gray backdrop with glows/smoke (the shadow soldiers): -Gray '79,79,79' keeps glows semi-transparent
    ... -In art-src\shadows-sheet.jpg -Cols 4 -Rows 2 -Gray '79,79,79' -Key 7 -Soft 38 -MinBlob 6 -Prefix sh -Scale 0.36 -Out assets\atlas\shadows
  Writes <Out>.png, <Out>.json and <Out>-preview.png (frames on a checkerboard with the foot point marked).
  Frame names are <Prefix>_r<row>c<col>, 1-based, in sheet coordinates (r1c1 = top-left of the sheet).
#>
param(
  [Parameter(Mandatory)][string]$In,
  [int]$Cols = 6, [int]$Rows = 3, [int]$ColFrom = 0, [int]$ColTo = -1,
  [string]$Prefix = 'f', [double]$Scale = 0.5, [Parameter(Mandatory)][string]$Out,
  [int]$Key = 12, [int]$Soft = 45, [int]$MinBlob = 60, [int]$AtlasWidth = 1024,
  [string]$Gray = ''     # 'r,g,b' of a flat gray backdrop: use the glow-preserving gray key instead of the green screen
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System; using System.Drawing; using System.Drawing.Imaging; using System.Drawing.Drawing2D; using System.Collections.Generic;
public static class Sheet {
  public static int[] Read(Bitmap b){ var d=b.LockBits(new Rectangle(0,0,b.Width,b.Height),ImageLockMode.ReadOnly,PixelFormat.Format32bppArgb); var a=new int[b.Width*b.Height]; System.Runtime.InteropServices.Marshal.Copy(d.Scan0,a,0,a.Length); b.UnlockBits(d); return a; }
  public static Bitmap Write(int[] a,int w,int h){ var b=new Bitmap(w,h,PixelFormat.Format32bppArgb); var d=b.LockBits(new Rectangle(0,0,w,h),ImageLockMode.WriteOnly,PixelFormat.Format32bppArgb); System.Runtime.InteropServices.Marshal.Copy(a,0,d.Scan0,a.Length); b.UnlockBits(d); return b; }
  static int R(int c){return (c>>16)&255;} static int G(int c){return (c>>8)&255;} static int B(int c){return c&255;}

  // 1+2: key out green, despill, mark ground-shadow pixels, drop specks
  public static int[] Key(int[] a,int w,int h,int key,int soft,int minBlob,out bool[] shadow){
    int n=a.Length; var o=new int[n]; shadow=new bool[n];
    for(int i=0;i<n;i++){ int c=a[i],r=R(c),g=G(c),b=B(c),mx=Math.Max(r,b),gr=g-mx;
      double al = 1.0 - (gr-key)/(double)soft; if(al>1) al=1; if(al<0) al=0;
      // ground shadow: clearly green but darker than the backdrop
      if(gr>40 && g<185 && g>35) shadow[i]=true;
      if(al<=0){ o[i]=0; continue; }
      if(g>mx) g=mx;                          // despill
      o[i]=((int)Math.Round(al*255)<<24)|(r<<16)|(g<<8)|b; }
    // remove small islands (JPEG noise)
    var lab=new int[n]; var q=new Queue<int>(); var comp=new List<int>();
    for(int s=0;s<n;s++){ if(lab[s]!=0 || ((o[s]>>24)&255)<20) continue; comp.Clear(); lab[s]=1; q.Enqueue(s);
      while(q.Count>0){ int i=q.Dequeue(); comp.Add(i); int x=i%w,y=i/w;
        for(int dy=-1;dy<=1;dy++) for(int dx=-1;dx<=1;dx++){ int X=x+dx,Y=y+dy; if(X<0||Y<0||X>=w||Y>=h) continue; int k=Y*w+X; if(lab[k]!=0||((o[k]>>24)&255)<20) continue; lab[k]=1; q.Enqueue(k);} }
      if(comp.Count<minBlob) foreach(int i in comp) o[i]=0; }
    for(int i=0;i<n;i++) if(((o[i]>>24)&255)<20) o[i]=0;
    // erode the shadow mask: the thin dark-green ring where outlines blend into the backdrop must not
    // join the ground ellipse (which is ~30px thick), or the "shadow" becomes the whole figure outline
    const int E=4; var er=new bool[n];
    for(int y=E;y<h-E;y++) for(int x=E;x<w-E;x++){ bool ok=true; for(int d=-E;d<=E&&ok;d++){ if(!shadow[(y+d)*w+x]||!shadow[y*w+x+d]) ok=false; } er[y*w+x]=ok; }
    shadow=er;
    return o;
  }

  // 1+2 for a flat GRAY backdrop (glow/smoke art): alpha from the colour distance to the backdrop, then the
  // backdrop is un-mixed out of the colour (f = bg + (c - bg)/alpha), so glows, smoke and particles stay as
  // semi-transparent pixels in their own colour, with no gray fringe. Ground shadows (darker, colourless
  // patches) are found for the foot anchor and removed.
  public static int[] KeyGray(int[] a,int w,int h,int bgr,int bgg,int bgb,int key,int soft,int minBlob,out bool[] shadow){
    int n=a.Length; var o=new int[n]; var sh=new bool[n];
    for(int i=0;i<n;i++){ int c=a[i],r=R(c),g=G(c),b=B(c);
      int dr=r-bgr,dg=g-bgg,db=b-bgb, mx=Math.Max(r,Math.Max(g,b)), mn=Math.Min(r,Math.Min(g,b)), chroma=mx-mn;
      double lum=(r+g+b)/3.0, dl=lum-(bgr+bgg+bgb)/3.0;
      // colourless and a bit darker than the backdrop: ground shadow candidate
      if(chroma<=7 && dl<-5 && dl>-42) sh[i]=true;
      double dist=Math.Max(Math.Abs(dr),Math.Max(Math.Abs(dg),Math.Abs(db)));
      // colour difference counts more than brightness: a faint purple tint is real glow, a faint gray shift is JPEG noise
      double sat=Math.Max(0,chroma-4)*1.6; if(sat>dist) dist=sat;
      double al=(dist-key)/(double)soft; if(al>1) al=1; if(al<=0){ o[i]=0; continue; }
      al=al*al*(3-2*al);                                       // smoothstep: soft edges, solid body
      int fr=(int)Math.Round(bgr+dr/al), fg=(int)Math.Round(bgg+dg/al), fb=(int)Math.Round(bgb+db/al);
      fr=Math.Max(0,Math.Min(255,fr)); fg=Math.Max(0,Math.Min(255,fg)); fb=Math.Max(0,Math.Min(255,fb));
      o[i]=((int)Math.Round(al*255)<<24)|(fr<<16)|(fg<<8)|fb; }
    // erode the shadow mask (outline anti-aliasing must not count), then clear the colourless dark pixels around it
    const int E=4; var er=new bool[n];
    for(int y=E;y<h-E;y++) for(int x=E;x<w-E;x++){ bool ok=true; for(int d=-E;d<=E&&ok;d++){ if(!sh[(y+d)*w+x]||!sh[y*w+x+d]) ok=false; } er[y*w+x]=ok; }
    const int D=7; var zone=new bool[n];
    for(int y=0;y<h;y++) for(int x=0;x<w;x++){ if(!er[y*w+x]) continue; for(int dy=-D;dy<=D;dy++) for(int dx=-D;dx<=D;dx++){ int X=x+dx,Y=y+dy; if(X>=0&&Y>=0&&X<w&&Y<h) zone[Y*w+X]=true; } }
    for(int i=0;i<n;i++) if(zone[i] && sh[i]) o[i]=0;
    // body holes: armour shades close to the backdrop gray came out see-through. Close small gaps in the solid
    // body (radius 3) and fill enclosed holes up to maxHole pixels with the original, fully opaque colour.
    var solid=new bool[n]; for(int i=0;i<n;i++) solid[i]=((o[i]>>24)&255)>=140;
    var cl=Morph(Morph(solid,w,h,3,true),w,h,3,false);
    var seen=new bool[n]; var fq=new Queue<int>(); var hole=new List<int>(); const int maxHole=900;
    for(int s=0;s<n;s++){ if(seen[s]||cl[s]) continue; hole.Clear(); bool edge=false; seen[s]=true; fq.Enqueue(s);
      while(fq.Count>0){ int i=fq.Dequeue(); hole.Add(i); int x=i%w,y=i/w; if(x==0||y==0||x==w-1||y==h-1) edge=true;
        foreach(int k in new[]{ x>0?i-1:-1, x<w-1?i+1:-1, y>0?i-w:-1, y<h-1?i+w:-1 }){ if(k<0||seen[k]||cl[k]) continue; seen[k]=true; fq.Enqueue(k);} }
      if(!edge && hole.Count<=maxHole) foreach(int i in hole) cl[i]=true; }
    for(int i=0;i<n;i++) if(cl[i] && !solid[i] && !zone[i]){ int al=(o[i]>>24)&255; if(al<200) o[i]=(255<<24)|(a[i]&0xFFFFFF); }
    // islands: only drop true specks (glow particles are small but real)
    var lab=new int[n]; var q=new Queue<int>(); var comp=new List<int>();
    for(int s=0;s<n;s++){ if(lab[s]!=0 || ((o[s]>>24)&255)<12) continue; comp.Clear(); lab[s]=1; q.Enqueue(s); int peak=0;
      while(q.Count>0){ int i=q.Dequeue(); comp.Add(i); peak=Math.Max(peak,(o[i]>>24)&255); int x=i%w,y=i/w;
        for(int dy=-1;dy<=1;dy++) for(int dx=-1;dx<=1;dx++){ int X=x+dx,Y=y+dy; if(X<0||Y<0||X>=w||Y>=h) continue; int k=Y*w+X; if(lab[k]!=0||((o[k]>>24)&255)<12) continue; lab[k]=1; q.Enqueue(k);} }
      if(comp.Count<minBlob && peak<160) foreach(int i in comp) o[i]=0; }
    for(int i=0;i<n;i++) if(((o[i]>>24)&255)<12) o[i]=0;
    shadow=er;
    return o;
  }

  // square dilate (grow=true) or erode, separable
  static bool[] Morph(bool[] m,int w,int h,int r,bool grow){
    var t=new bool[m.Length]; var o=new bool[m.Length];
    for(int y=0;y<h;y++) for(int x=0;x<w;x++){ bool v=!grow; for(int d=-r;d<=r;d++){ int X=x+d; bool p=X>=0&&X<w&&m[y*w+X]; if(grow?p:!p){ v=grow; break; } } t[y*w+x]=v; }
    for(int y=0;y<h;y++) for(int x=0;x<w;x++){ bool v=!grow; for(int d=-r;d<=r;d++){ int Y=y+d; bool p=Y>=0&&Y<h&&t[Y*w+x]; if(grow?p:!p){ v=grow; break; } } o[y*w+x]=v; }
    return o;
  }

  // 3: label blobs, return per-pixel cell index (-1 = empty) using each blob's centroid
  public static int[] Cells(int[] o,int w,int h,int cols,int rows){
    int n=o.Length; var cell=new int[n]; for(int i=0;i<n;i++) cell[i]=-1;
    var seen=new bool[n]; var q=new Queue<int>(); var comp=new List<int>();
    double cw=w/(double)cols, ch=h/(double)rows;
    for(int s=0;s<n;s++){ if(seen[s]||o[s]==0) continue; comp.Clear(); seen[s]=true; q.Enqueue(s); double sx=0,sy=0,sw=0;
      while(q.Count>0){ int i=q.Dequeue(); comp.Add(i); int x=i%w,y=i/w; double al=((o[i]>>24)&255)/255.0; sx+=x*al; sy+=y*al; sw+=al;
        for(int dy=-1;dy<=1;dy++) for(int dx=-1;dx<=1;dx++){ int X=x+dx,Y=y+dy; if(X<0||Y<0||X>=w||Y>=h) continue; int k=Y*w+X; if(seen[k]||o[k]==0) continue; seen[k]=true; q.Enqueue(k);} }
      int cx=Math.Min(cols-1,(int)(sx/sw/cw)), cy=Math.Min(rows-1,(int)(sy/sw/ch)); int id=cy*cols+cx;
      foreach(int i in comp) cell[i]=id; }
    return cell;
  }

  // 4: centre of the largest shadow blob inside a cell rect
  public static double[] ShadowCentre(bool[] sh,int w,int h,int x0,int y0,int x1,int y1){
    var seen=new bool[w*h]; var q=new Queue<int>(); int best=0; double[] res=null;
    for(int y=y0;y<y1;y++) for(int x=x0;x<x1;x++){ int s=y*w+x; if(!sh[s]||seen[s]) continue; seen[s]=true; q.Enqueue(s); int cnt=0,bx0=x,bx1=x,by0=y,by1=y;
      while(q.Count>0){ int i=q.Dequeue(); cnt++; int X=i%w,Y=i/w; if(X<bx0)bx0=X; if(X>bx1)bx1=X; if(Y<by0)by0=Y; if(Y>by1)by1=Y;
        foreach(int k in new[]{ X>x0?i-1:-1, X<x1-1?i+1:-1, Y>y0?i-w:-1, Y<y1-1?i+w:-1 }){ if(k<0||seen[k]||!sh[k]) continue; seen[k]=true; q.Enqueue(k);} }
      if(cnt>best){ best=cnt; res=new double[]{ (bx0+bx1)/2.0, (by0+by1)/2.0, bx1-bx0, by1-by0, cnt }; } }
    return res;
  }

  public static Bitmap Resize(Bitmap src,int w,int h){
    var b=new Bitmap(w,h,PixelFormat.Format32bppPArgb);
    using(var g=Graphics.FromImage(b)){ g.InterpolationMode=InterpolationMode.HighQualityBicubic; g.PixelOffsetMode=PixelOffsetMode.HighQuality; g.CompositingMode=CompositingMode.SourceCopy; g.SmoothingMode=SmoothingMode.HighQuality;
      using(var ia=new ImageAttributes()){ ia.SetWrapMode(WrapMode.TileFlipXY); g.DrawImage(src,new Rectangle(0,0,w,h),0,0,src.Width,src.Height,GraphicsUnit.Pixel,ia);} }
    return b;
  }
}
"@

$src = [System.Drawing.Bitmap]::FromFile((Resolve-Path $In))
$w = $src.Width; $h = $src.Height
$px = [Sheet]::Read($src); $src.Dispose()
$shadow = $null
if ($Gray) {
  $bg = $Gray.Split(',') | ForEach-Object { [int]$_ }
  $keyed = [Sheet]::KeyGray($px, $w, $h, $bg[0], $bg[1], $bg[2], $Key, $Soft, $MinBlob, [ref]$shadow)
} else { $keyed = [Sheet]::Key($px, $w, $h, $Key, $Soft, $MinBlob, [ref]$shadow) }
$cells = [Sheet]::Cells($keyed, $w, $h, $Cols, $Rows)
if ($ColTo -lt 0) { $ColTo = $Cols - 1 }
$cw = $w / $Cols; $ch = $h / $Rows

# per-frame bounding boxes + foot points (full-res sheet coordinates)
$frames = @()
for ($r = 0; $r -lt $Rows; $r++) { for ($c = $ColFrom; $c -le $ColTo; $c++) {
  $id = $r * $Cols + $c
  $x0 = $w; $y0 = $h; $x1 = -1; $y1 = -1
  $cx0 = [int][Math]::Max(0, ($c - 0.5) * $cw); $cx1 = [int][Math]::Min($w, ($c + 1.5) * $cw)
  $cy0 = [int][Math]::Max(0, ($r - 0.5) * $ch); $cy1 = [int][Math]::Min($h, ($r + 1.5) * $ch)
  for ($y = $cy0; $y -lt $cy1; $y++) { $row = $y * $w; for ($x = $cx0; $x -lt $cx1; $x++) { if ($cells[$row + $x] -eq $id) { if ($x -lt $x0) { $x0 = $x }; if ($x -gt $x1) { $x1 = $x }; if ($y -lt $y0) { $y0 = $y }; if ($y -gt $y1) { $y1 = $y } } } }
  if ($x1 -lt 0) { continue }
  $sc = [Sheet]::ShadowCentre($shadow, $w, $h, [int]($c * $cw), [int]($r * $ch), [int](($c + 1) * $cw), [int](($r + 1) * $ch))
  if ($sc) { $ax = $sc[0]; $ay = $sc[1] } else { $ax = ($x0 + $x1) / 2; $ay = $y1; Write-Warning "no shadow in r$($r+1)c$($c+1); using bbox bottom" }
  $frames += [pscustomobject]@{ name = "${Prefix}_r$($r+1)c$($c+1)"; id = $id; x0 = $x0; y0 = $y0; x1 = $x1; y1 = $y1; ax = $ax; ay = $ay }
} }

# shared logical frame: foot point at the same spot in every frame, centred horizontally (so flipX pivots on the feet)
$L = 0; $Rt = 0; $U = 0; $D = 0
foreach ($f in $frames) { $L = [Math]::Max($L, $f.ax - $f.x0); $Rt = [Math]::Max($Rt, $f.x1 + 1 - $f.ax); $U = [Math]::Max($U, $f.ay - $f.y0); $D = [Math]::Max($D, $f.y1 + 1 - $f.ay) }
$half = [Math]::Ceiling([Math]::Max($L, $Rt) * $Scale) + 1
$SW = [int](2 * $half); $SU = [int]([Math]::Ceiling($U * $Scale) + 1); $SH = [int]($SU + [Math]::Ceiling($D * $Scale) + 1)

# crop + scale each frame
$full = [Sheet]::Write($keyed, $w, $h)
$imgs = @{}
foreach ($f in $frames) {
  $fw = $f.x1 - $f.x0 + 1; $fh = $f.y1 - $f.y0 + 1
  # copy only this frame's pixels (neighbouring frames' effects can overlap the box)
  $buf = New-Object int[] ($fw * $fh)
  for ($y = 0; $y -lt $fh; $y++) { $row = ($f.y0 + $y) * $w; for ($x = 0; $x -lt $fw; $x++) { $i = $row + $f.x0 + $x; if ($cells[$i] -eq $f.id) { $buf[$y * $fw + $x] = $keyed[$i] } } }
  $crop = [Sheet]::Write($buf, $fw, $fh)
  $tw = [int][Math]::Max(1, [Math]::Round($fw * $Scale)); $th = [int][Math]::Max(1, [Math]::Round($fh * $Scale))
  $imgs[$f.name] = [Sheet]::Resize($crop, $tw, $th); $crop.Dispose()
  $f | Add-Member ox ([int][Math]::Round($half + ($f.x0 - $f.ax) * $Scale)) ; $f | Add-Member oy ([int][Math]::Round($SU + ($f.y0 - $f.ay) * $Scale))
  $f | Add-Member tw $tw; $f | Add-Member th $th
}
$full.Dispose()

# shelf pack
$pad = 2; $cx = $pad; $cy = $pad; $shelf = 0
foreach ($f in ($frames | Sort-Object th -Descending)) {
  if ($cx + $f.tw + $pad -gt $AtlasWidth) { $cx = $pad; $cy += $shelf + $pad; $shelf = 0 }
  $f | Add-Member px $cx; $f | Add-Member py $cy
  $cx += $f.tw + $pad; $shelf = [Math]::Max($shelf, $f.th)
}
$AH = 1; while ($AH -lt $cy + $shelf + $pad) { $AH *= 2 }
$atlas = New-Object System.Drawing.Bitmap $AtlasWidth, $AH, ([System.Drawing.Imaging.PixelFormat]::Format32bppPArgb)
$g = [System.Drawing.Graphics]::FromImage($atlas); $g.CompositingMode = 'SourceCopy'
foreach ($f in $frames) { $g.DrawImageUnscaled($imgs[$f.name], $f.px, $f.py) }
$g.Dispose()
$dir = Split-Path -Parent $Out; if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
$atlas.Save("$Out.png", [System.Drawing.Imaging.ImageFormat]::Png)

# Phaser JSON hash
$ay = [Math]::Round($SU / $SH, 4)
$fr = [ordered]@{}
foreach ($f in $frames) {
  $fr[$f.name] = [ordered]@{ frame = [ordered]@{ x = $f.px; y = $f.py; w = $f.tw; h = $f.th }; rotated = $false; trimmed = $true
    spriteSourceSize = [ordered]@{ x = $f.ox; y = $f.oy; w = $f.tw; h = $f.th }; sourceSize = [ordered]@{ w = $SW; h = $SH }; anchor = [ordered]@{ x = 0.5; y = $ay } }
}
$json = [ordered]@{ frames = $fr; meta = [ordered]@{ app = 'tools/sprite-sheet.ps1'; image = (Split-Path -Leaf "$Out.png"); size = [ordered]@{ w = $AtlasWidth; h = $AH }; scale = $Scale; frameSize = [ordered]@{ w = $SW; h = $SH }; foot = [ordered]@{ x = $half; y = $SU } } }
$json | ConvertTo-Json -Depth 6 -Compress | Set-Content -Encoding utf8 "$Out.json"

# preview: each logical frame on a checkerboard, foot point marked
$nc = $ColTo - $ColFrom + 1
$pv = New-Object System.Drawing.Bitmap ($SW * $nc), ($SH * $Rows)
$g = [System.Drawing.Graphics]::FromImage($pv)
for ($y = 0; $y -lt $pv.Height; $y += 8) { for ($x = 0; $x -lt $pv.Width; $x += 8) { $c = if ((($x + $y) / 8) % 2) { [System.Drawing.Color]::FromArgb(70, 70, 90) } else { [System.Drawing.Color]::FromArgb(50, 50, 66) }; $g.FillRectangle((New-Object System.Drawing.SolidBrush $c), $x, $y, 8, 8) } }
foreach ($f in $frames) {
  $col = ($f.id % $Cols) - $ColFrom; $row = [Math]::Floor($f.id / $Cols)
  $bx = $col * $SW; $by = $row * $SH
  $g.DrawImage($imgs[$f.name], $bx + $f.ox, $by + $f.oy)
  $g.DrawRectangle([System.Drawing.Pens]::DimGray, $bx, $by, $SW - 1, $SH - 1)
  $g.DrawLine([System.Drawing.Pens]::Yellow, $bx + $half - 6, $by + $SU, $bx + $half + 6, $by + $SU); $g.DrawLine([System.Drawing.Pens]::Yellow, $bx + $half, $by + $SU - 6, $bx + $half, $by + $SU + 6)
  $g.DrawString($f.name, (New-Object System.Drawing.Font 'Arial', 8), [System.Drawing.Brushes]::White, $bx + 2, $by + 2)
}
$g.Dispose(); $pv.Save("$Out-preview.png", [System.Drawing.Imaging.ImageFormat]::Png)
"$($frames.Count) frames, logical frame ${SW}x${SH}, foot at ($half,$SU), atlas ${AtlasWidth}x${AH}"
