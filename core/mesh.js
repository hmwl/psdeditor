// Read-only subdivision budget used by text rendering.
const patchCountX = cols => Math.max(1, (cols - 1) / 3);
const patchCountY = rows => Math.max(1, (rows - 1) / 3);

export function warpSubdivisionPlan(points,cols,rows,minimum=18,{tolerance=.2,scale=1,maxSubdiv=512}={}){
 const nx=patchCountX(cols),ny=patchCountY(rows),base=Math.max(1,Math.ceil(minimum)),cap=Math.max(base,Math.min(512,maxSubdiv));
 const U=Array(nx).fill(base),V=Array(ny).fill(base),tol=Math.max(.001,tolerance/Math.max(1,scale));
 const norm=(x,y)=>Math.hypot(x,y),at=(px,py,c,r)=>points[(py*3+r)*cols+px*3+c];
 for(let py=0;py<ny;py++)for(let px=0;px<nx;px++){
  let uu=0,vv=0,uv=0;
  for(let r=0;r<4;r++)for(let c=0;c<2;c++){const a=at(px,py,c,r),b=at(px,py,c+1,r),d=at(px,py,c+2,r);uu=Math.max(uu,6*norm(a.x-2*b.x+d.x,a.y-2*b.y+d.y));}
  for(let c=0;c<4;c++)for(let r=0;r<2;r++){const a=at(px,py,c,r),b=at(px,py,c,r+1),d=at(px,py,c,r+2);vv=Math.max(vv,6*norm(a.x-2*b.x+d.x,a.y-2*b.y+d.y));}
  for(let r=0;r<3;r++)for(let c=0;c<3;c++){const a=at(px,py,c,r),b=at(px,py,c+1,r),d=at(px,py,c,r+1),e=at(px,py,c+1,r+1);uv=Math.max(uv,9*norm(e.x-b.x-d.x+a.x,e.y-b.y-d.y+a.y));}
  let u=Math.max(base,Math.ceil(Math.sqrt(3*uu/(8*tol)))),v=Math.max(base,Math.ceil(Math.sqrt(3*vv/(8*tol))));
  const factor=Math.max(1,Math.sqrt(3*uv/(4*tol*u*v)));u=Math.ceil(u*factor);v=Math.ceil(v*factor);
  U[px]=Math.max(U[px],Math.min(cap,u));V[py]=Math.max(V[py],Math.min(cap,v));
 }
 return {u:U,v:V,tolerance:tol};
}
