'use strict';

// 정적 객체를 놓는 기준 높이. 수면·다리·기단 높이는 각 파일의 설정을 따른다.
const SURFACE_HEIGHTS=Object.freeze({grass:-0.08,pathOffset:0.002});
function getPathSurfaceHeight(){return SURFACE_HEIGHTS.grass+SURFACE_HEIGHTS.pathOffset;}

// (x, z) 위치의 높이를 설치 면 삼각형의 barycentric 보간으로 구한다. 삼각형 검색용 격자는 로딩 때 한 번 만든다.
// 여러 면이 겹치면 가장 높은 면(산책로·기단·주춧돌)을 고른다.
function createSurfaceHeightQuery(meshes){
  const cells=new Map(),cellSize=8;
  for(const mesh of meshes){
    if(!mesh)continue;
    const p=mesh.positions,indices=mesh.indices;
    for(let i=0;i<indices.length;i+=3){
      const vertices=[0,1,2].map(j=>Array.from(p.slice(indices[i+j]*3,indices[i+j]*3+3)));
      const [a,b,c]=vertices,det=(b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]);
      if(Math.abs(det)<1e-8)continue; // 수직 벽은 설치 면에서 제외
      const triangle={a,b,c,det};
      const xs=vertices.map(v=>v[0]),zs=vertices.map(v=>v[2]);
      for(let x=Math.floor(Math.min(...xs)/cellSize);x<=Math.floor(Math.max(...xs)/cellSize);x++)
        for(let z=Math.floor(Math.min(...zs)/cellSize);z<=Math.floor(Math.max(...zs)/cellSize);z++){
          const key=x+','+z;if(!cells.has(key))cells.set(key,[]);cells.get(key).push(triangle);
        }
    }
  }
  return (x,z)=>{
    let height=SURFACE_HEIGHTS.grass;
    for(const {a,b,c,det}of cells.get(Math.floor(x/cellSize)+','+Math.floor(z/cellSize))||[]){
      const u=((x-a[0])*(c[2]-a[2])-(z-a[2])*(c[0]-a[0]))/det;
      const v=((b[0]-a[0])*(z-a[2])-(b[2]-a[2])*(x-a[0]))/det;
      if(u>=-1e-6&&v>=-1e-6&&u+v<=1.000001)height=Math.max(height,a[1]+u*(b[1]-a[1])+v*(c[1]-a[1]));
    }
    return height;
  };
}
