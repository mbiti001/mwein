<?php
// Deterministic sizing only: build the tab and touch icons from the approved 1D pulse icon.
// Source: site/assets/mwein-icon-512.png (rendered from mwein-icon.svg).
$root=dirname(__DIR__).'/site';$source=imagecreatefrompng($root.'/assets/mwein-icon-512.png');imagealphablending($source,false);imagesavealpha($source,true);
$pngs=[];
foreach([16,32,48,180] as $size){
 $im=imagecreatetruecolor($size,$size);imagealphablending($im,false);imagesavealpha($im,true);imagefill($im,0,0,imagecolorallocatealpha($im,0,0,0,127));
 // iOS paints transparent corners black, so the touch icon gets a solid blue square.
 if($size===180){imagefill($im,0,0,imagecolorallocate($im,0x1a,0x4f,0x96));imagealphablending($im,true);}
 imagecopyresampled($im,$source,0,0,0,0,$size,$size,imagesx($source),imagesy($source));
 ob_start();imagepng($im);$png=ob_get_clean();file_put_contents($root.'/assets/'.($size===180?'apple-touch-icon.png':'favicon-'.$size.'.png'),$png);if($size!==180)$pngs[$size]=$png;
}
$header=pack('vvv',0,1,count($pngs));$entries='';$body='';$offset=6+16*count($pngs);
foreach($pngs as $size=>$png){$entries.=pack('CCCCvvVV',$size,$size,0,0,1,32,strlen($png),$offset);$body.=$png;$offset+=strlen($png);}
file_put_contents($root.'/favicon.ico',$header.$entries.$body);
echo "16, 32, 48px tab icons, favicon.ico and 180px touch icon built from the 1D pulse icon.\n";
