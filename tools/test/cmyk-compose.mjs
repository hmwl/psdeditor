import fs from 'node:fs';
import assert from 'node:assert/strict';
import {compositeCMYK,sampleCMYK} from '../../core/cmyk-compose.js';
import {writePsd,rebuildPsdReplacingLayerPixels,replacePsdCompositeImage} from '../../core/psd-write.js';
import {convertDocument,setEmbeddedProfile,readEmbeddedProfile} from '../../core/doc-mode.js';
import {parsePsdRaster} from '../../core/psd-raster.js';
import {decodeCompositeImage,encodeCompositeImage,readSections,Compression} from '../../core/psd-image.js';
import {parsePsdDocument} from '../../core/psd-document.js';
import {sRGBProfile,loadGenericCmykProfile,parseIcc} from '../../core/icc.js';
import {makeCodec} from '../../core/color-convert.js';
import {refreshComposite,renderLayers} from '../../server/doc-render.js';
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/cmyk-native-blends.json',import.meta.url)));
const transparentFixture=JSON.parse(fs.readFileSync(new URL('./fixtures/cmyk-transparent-cache.json',import.meta.url)));
let passed=0,rejected=0;
for(const r of fixture.rows){
 const max=r.depth===16?65535:255,Type=r.depth===16?Uint16Array:Uint8Array;
 const layer=(values,opacity,blendMode)=>({bounds:{left:0,top:0,right:1,bottom:1},width:1,height:1,opacity,blendMode,nativePlanes:Object.fromEntries([...values.map((v,c)=>[c,new Type([v])]),[-1,new Type([max])]])});

 const diffFill = r.depth===8&&r.mode==='diff'&&r.opacity<255;
 const topLayer = diffFill ? {...layer(r.top,255,'diff'),fillOpacity:r.opacity} : layer(r.top,r.opacity,r.mode);
 const doc={width:1,height:1,depth:r.depth,mode:4,layers:[layer(r.base,255,'norm'),topLayer]},out=compositeCMYK(doc);
 assert.equal(out.supported,true,JSON.stringify(out));for(let c=0;c<4;c++)assert.ok(Math.abs(out.planes[c][0]-r.ps[c])<=(r.depth===16?2:1),JSON.stringify(r));passed++;
 doc.layers[1].effects={enabled:true};assert.equal(compositeCMYK(doc).supported,false,'效果不允许隐式重新分色');
 if(diffFill){
  const semi=layer(r.top,255,'diff'); semi.fillOpacity=r.opacity; semi.nativePlanes[-1]=new Type([max-1]);
  assert.equal(compositeCMYK({...doc,layers:[layer(r.base,255,'norm'),semi]}).supported,false,'透明源 + 差值低不透明度仍未标定');
 }
}
const profile=await loadGenericCmykProfile();
for(const depth of [8,16]){
 const max=depth===16?65535:255,Type=depth===16?Uint16Array:Uint8Array,W=1024,rgba=new Uint8Array(W*4).fill(255),bounds={left:0,top:0,right:W,bottom:1};
 let b=convertDocument(writePsd({width:W,height:1,layers:[{name:'K only',bounds,rgba}],composite:rgba}),{mode:'cmyk',depth},{srcProfile:sRGBProfile(),dstProfile:profile}).buffer;
 const planes={};for(const c of [0,1,2])planes[c]=new Type(W).fill(max);planes[3]=Type.from({length:W},(_,i)=>depth===16?i*53:Math.round(i*255/(W-1)));planes[-1]=new Type(W).fill(max);
 b=rebuildPsdReplacingLayerPixels(b,0,rgba,bounds,null,{nativePlanes:planes});
 const doc=await parsePsdRaster(b,{keepNativePlanes:true,strictChannels:true}),native=compositeCMYK(doc);
 const merged=decodeCompositeImage(replacePsdCompositeImage(b,null,{nativeComposite:native}));
 for(let c=0;c<4;c++)assert.deepEqual([...merged.channels[c]],[...planes[c]],'缓存保原墨量，不经过RGB反分色');
 assert.deepEqual(sampleCMYK(native,0,0),[0,0,0,100]);
 const refreshed=await refreshComposite(b);assert.equal(refreshed.warning,undefined);const flat=decodeCompositeImage(refreshed.buffer);
 for(let c=0;c<4;c++)assert.deepEqual([...flat.channels[c]],[...planes[c]],'服务端刷新保持纯K及16位梯度');
 const render=await renderLayers(setEmbeddedProfile(b,null));assert.equal(render.assumedProfile,true);assert.equal(render.nativeComposite.supported,true);
  const semi={...doc,layers:doc.layers.map(l=>({...l,opacity:128}))},transparent=compositeCMYK(semi),extra=new Type(W).fill(depth===16?12345:37),section=readSections(b);
  const oldBody=encodeCompositeImage({planes:[...planesFrom(planes),extra],width:W,height:1,depth,compression:Compression.RAW});
  const withExtra=new Uint8Array(section.imageData.off+oldBody.length);withExtra.set(new Uint8Array(b).subarray(0,section.imageData.off));withExtra.set(oldBody,section.imageData.off);new DataView(withExtra.buffer).setUint16(12,5);
  const transBytes=replacePsdCompositeImage(withExtra,null,{nativeComposite:transparent}),transDoc=parsePsdDocument(transBytes),trans=decodeCompositeImage(transBytes);
  assert.equal(transDoc.header.channels,6);assert.ok(transDoc.layerInfo.countRaw<0,'声明新增合成透明度');
  assert.deepEqual([...trans.channels[5]],[...extra],'原有Alpha通道不能当作合成透明度覆盖');
  for(let c=0;c<4;c++)assert.deepEqual([...trans.channels[c]],[...transparent.planes[c]].map((v,i)=>Math.round(max-(max-v)*transparent.alpha[i]/max)),'合成缓存四色按PS纸白matte写盘');
  assert.deepEqual([...transparent.planes[3]],[...planes[3]],'写盘不能改变原生未关联K显示通道');
  assert.deepEqual([...trans.channels[4]],[...transparent.alpha],'合成透明度独立保留');
  const twice=decodeCompositeImage(replacePsdCompositeImage(transBytes,null,{nativeComposite:transparent}));
  assert.equal(twice.channels.length,6,'已有透明标记不能重复增加通道');
  assert.deepEqual([...twice.channels[5]],[...extra],'重复刷新仍保原有附加alpha');
 const before=doc.layers[0].rgba,after=new Uint8ClampedArray(before);after[400]=200;after[401]=80;after[402]=50;
 const edited=rebuildPsdReplacingLayerPixels(b,0,after,bounds,null,{nativeSource:planes,displaySource:before,nativeProfile:profile.bytes});
 const read=await parsePsdRaster(edited,{keepNativePlanes:true,strictChannels:true});
 for(let c=0;c<4;c++)for(let i=0;i<W;i++)if(i!==100)assert.equal(read.layers[0].nativePlanes[c][i],planes[c][i],'RGB编辑也只改触及像素，其他K不被重分色');
 const malformed={...native,width:1};assert.throws(()=>replacePsdCompositeImage(b,null,{nativeComposite:malformed}),/不一致/);
}
for(const row of transparentFixture.rows){
 const max=row.depth===16?65535:255,Type=row.depth===16?Uint16Array:Uint8Array,rgba=Uint8Array.from([0,0,0,255]),bounds={left:0,top:0,right:1,bottom:1};
 const source=convertDocument(writePsd({width:1,height:1,layers:[{name:'transparent oracle',bounds,rgba}],composite:rgba}),{mode:'cmyk',depth:row.depth},{srcProfile:sRGBProfile(),dstProfile:profile}).buffer;
 const native={supported:true,width:1,height:1,depth:row.depth,planes:row.unassociated.map(v=>Type.of(v)),alpha:Type.of(row.alpha)};
 const ps=decodeCompositeImage(replacePsdCompositeImage(source,null,{nativeComposite:native}));
 for(let c=0;c<4;c++)assert.ok(Math.abs(ps.channels[c][0]-row.ps[c])<=(row.depth===16?2:0),JSON.stringify(row));
 assert.equal(ps.channels[4][0],row.alpha,'writer保持输入alpha精确值');
 assert.ok(Math.abs(ps.channels[4][0]-row.psAlpha)<=(row.depth===16?1:0));
 assert.deepEqual(native.planes.map(p=>p[0]),row.unassociated,'oracle写回不得原地matte原生色板');
}

{
 const W=256, px=(planes,alpha)=>({bounds:{left:0,top:0,right:W,bottom:1},width:W,height:1,opacity:255,blendMode:'norm',nativePlanes:{...planes,[-1]:alpha}});
 const adj={adjustment:{key:'post',params:{levels:4}}};
 const want=Uint8Array.from({length:W},(_,i)=>{const b=Math.min(3,Math.floor(i*4/256));return b===3?255:b*85;});
 const c8=px([Uint8Array.from({length:W},(_,i)=>255-i),new Uint8Array(W).fill(255),new Uint8Array(W).fill(255),new Uint8Array(W).fill(255)],new Uint8Array(W).fill(255));
 const out8=compositeCMYK({width:W,height:1,depth:8,mode:4,layers:[c8,adj]});
 assert.equal(out8.supported,true,JSON.stringify(out8.reasons));
 for(let i=0;i<W;i++)assert.equal(255-out8.planes[0][i],want[i],`青墨量${i}：得到${255-out8.planes[0][i]}，PS${want[i]}`);
 assert.equal(255-out8.planes[0][127],85,'127 属第 2 档（PS floor-bin，非四舍五入）');
 assert.equal(255-out8.planes[0][128],170,'128 起进入第 3 档');
 const c16=px([Uint16Array.from({length:W},(_,i)=>65535-i*257),new Uint16Array(W).fill(65535),new Uint16Array(W).fill(65535),new Uint16Array(W).fill(65535)],new Uint16Array(W).fill(65535));
 const out16=compositeCMYK({width:W,height:1,depth:16,mode:4,layers:[c16,adj]});
 assert.equal(out16.supported,true,'16 位应由同一张 256 项表按 max 缩放支持：'+JSON.stringify(out16.reasons));

 for(let i=0;i<W;i++)assert.ok([0,21845,43690,65535].includes(65535-out16.planes[0][i]),`16 位墨量${65535-out16.planes[0][i]} 不在档位上`);
}


const gradRampFixture=new URL('../../corpus/real/probe-cmyk-ramps.psd',import.meta.url);
if(fs.existsSync(gradRampFixture)){
 const raw=new Uint8Array(fs.readFileSync(gradRampFixture));
 const codec=makeCodec(parseIcc(readEmbeddedProfile(raw)));
 const base=await parsePsdRaster(raw,{keepNativePlanes:true,strictChannels:true});
 const W=base.width,Hh=base.height;
 const adj=(colorStops)=>({width:0,height:0,bounds:{left:0,top:0,right:0,bottom:0},opacity:255,blendMode:'norm',
  adjustment:{key:'grdm',params:{version:1,reverse:false,dither:false,name:'',colorStops}}});
 const stop=(loc,rgb)=>({location:loc,midpoint:50,mode:0,color:[rgb[0]*257,rgb[1]*257,rgb[2]*257,0]});
 const colorAdj=adj([stop(0,[0,40,140]),stop(2048,[240,220,40]),stop(4096,[120,0,60])]);
 const bwAdj=adj([stop(0,[0,0,0]),stop(4096,[255,255,255])]);
 const run=a=>compositeCMYK({...base,layers:[...base.layers,a]},W,Hh,{codec});
 const pxAt=(out,x,y)=>[0,1,2,3].map(c=>out.planes[c][y*W+x]);
 const near=(got,want,label)=>{for(let c=0;c<4;c++)assert.ok(Math.abs(got[c]-want[c])<=3,`${label} 通道${c}：得到${got[c]}，PS ${want[c]}`);};
 const c1=run(colorAdj);
 assert.equal(c1.supported,true,JSON.stringify(c1.reasons));
 near(pxAt(c1,2,140),[113,0,92,194],'三色标·无墨（t=1）');
 near(pxAt(c1,130,140),[221,222,38,255],'三色标·K50%（t=0.5）');
 near(pxAt(c1,258,140),[0,17,188,255],'三色标·K100%（t=0）');
 near(pxAt(c1,258,20),[196,154,47,232],'三色标·纯青100%（t=0.701）');
 const c2=run(bwAdj);
 assert.equal(c2.supported,true,JSON.stringify(c2.reasons));
 near(pxAt(c2,130,140),[137,143,142,153],'黑白·K50%（t=0.5，输入是存储亮度×K 而非 ICC 灰度）');
 assert.equal(pxAt(c2,2,140)[0],255,'黑白·纸白');
 const smoo=adj([stop(0,[0,0,0]),stop(4096,[255,255,255])]);
 smoo.adjustment.params.method='Smoo';
 assert.equal(run(smoo).supported,false,'Smoo 方法必须拒绝而不是静默按经典算');
} else console.log('（跳过 CMYK 渐变映射实测回归：缺少 corpus/real/probe-cmyk-ramps.psd）');

{
 const W=2, base={bounds:{left:0,top:0,right:W,bottom:1},width:W,height:1,opacity:255,blendMode:'norm',
  nativePlanes:{0:new Uint8Array([100,100]),1:new Uint8Array([100,100]),2:new Uint8Array([100,100]),3:new Uint8Array([100,100]),[-1]:new Uint8Array([255,255])}};
 const adj={width:0,height:0,bounds:{left:0,top:0,right:0,bottom:0},opacity:128,blendMode:'norm',
  mask:{width:2,height:1,left:0,top:0,defaultColor:0,flags:0,disabled:false,invert:false,relative:false},
  nativePlanes:{[-2]:new Uint8Array([255,0])},
  adjustment:{key:'nvrt',params:{}}};
 const out=compositeCMYK({width:W,height:1,depth:8,mode:4,layers:[base,adj]});
 assert.equal(out.supported,true,JSON.stringify(out.reasons));
 assert.ok(Math.abs(out.planes[0][0]-128)<=1,`蒙版内未被 mask×opacity 混合：${out.planes[0][0]}`);
 assert.equal(out.planes[0][1],100,'蒙版外必须保持原值');
 const noMask=compositeCMYK({width:W,height:1,depth:8,mode:4,layers:[base,{...adj,mask:null,nativePlanes:undefined}]});
 assert.equal(noMask.supported,true);assert.equal(noMask.planes[0][0],128,'仅不透明度时按 128/255 混合');
}

{
 const W=2, mk=v=>new Uint8Array([v,v]);
 const base={bounds:{left:0,top:0,right:W,bottom:1},width:W,height:1,opacity:255,blendMode:'norm',
  nativePlanes:{0:mk(100),1:mk(100),2:mk(100),3:mk(100),[-1]:mk(255)}};
 const end={group:{type:3},width:0,height:0,bounds:{left:0,top:0,right:0,bottom:0}};
 const adj={width:0,height:0,bounds:{left:0,top:0,right:0,bottom:0},opacity:255,blendMode:'norm',adjustment:{key:'nvrt',params:{}}};
 const head={group:{type:1,blendKey:'pass'},width:0,height:0,bounds:{left:0,top:0,right:0,bottom:0},blendMode:'pass',opacity:255,
  mask:{width:W,height:1,left:0,top:0,defaultColor:0,disabled:false,invert:false},
  nativePlanes:{[-2]:new Uint8Array([255,0])}};
 const out=compositeCMYK({width:W,height:1,depth:8,mode:4,layers:[base,end,adj,head]});
 assert.equal(out.supported,true,JSON.stringify(out.reasons));
 assert.equal(out.planes[0][0],155,'组蒙版内应反相（存储值 255−100）');
 assert.equal(out.planes[0][1],100,'组蒙版外必须保持原值');
 const iso={...head,group:{type:1,blendKey:'hue '},blendMode:'hue '};
 assert.equal(compositeCMYK({width:W,height:1,depth:8,mode:4,layers:[base,end,adj,iso]}).supported,false,'未验证的隔离组混合模式必须拒绝');
}
function planesFrom(p){return [0,1,2,3].map(c=>p[c]);}
console.log(`✓ ${passed}个真实PS原生CMYK混合参考（含8位差值低不透明度），透明源差值等未标定组合正确拒绝；纯K/16位梯度/缓存/局部编辑保黑版`);
