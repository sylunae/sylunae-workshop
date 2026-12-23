require('ag-psd').initializeCanvas(null,(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)}));
const fs=require('fs'),{Resvg}=require('@resvg/resvg-js'),sp=require('svgpath'),{PNG}=require('pngjs'),{writePsdBuffer,readPsd}=require('ag-psd')
const svg=fs.readFileSync('Moon-II/A-star.svg','utf8'),n=1024,s=n/100
const data=['M0 0H100V100H0Z',...Array.from(svg.matchAll(/ d="([^"]+)"/g),m=>m[1])]
const render=x=>PNG.sync.read(new Resvg(x).render().asPng())
const children=data.map((d,i)=>{
let path=sp(d).abs().unarc()
if(i===2)path.transform('translate(69 31) rotate(36)')
if(i===4)path.translate(1,-2)
path.scale(s)
const knots=[]
path.iterate(([cmd,...p],j,x,y)=>{
if(cmd==='Z')return
if(cmd==='H')p.push(y)
if(cmd==='V')p.unshift(x)
let [a,b]=p.slice(-2)
if(cmd==='Q')p=[(x+2*p[0])/3,(y+2*p[1])/3,(a+2*p[0])/3,(b+2*p[1])/3,a,b]
if(p.length===6)knots.at(-1).points.splice(4,2,...p.slice(0,2))
knots.push({linked:false,points:[...(p.length===6?p.slice(2,4):[a,b]),a,b,a,b]})
})
if(Math.hypot(...[2,3].map(k=>knots[0].points[k]-knots.at(-1).points[k]))<.001)knots[0].points.splice(0,2,...knots.pop().points.slice(0,2))
knots.forEach(({points:p},j)=>{if(Math.hypot(p[0]-p[2],p[1]-p[3])>.01&&Math.hypot(p[4]-p[2],p[5]-p[3])>.01&&Math.abs((p[0]-p[2])*(p[5]-p[3])-(p[1]-p[3])*(p[4]-p[2]))<.01)knots[j].linked=true})
const w=[0,4.2,4.2,2.6,0][i]*s, color=i?'#ffffff':'#202124',vectorFill={type:'color',color:i?{r:255,g:255,b:255}:{r:32,g:33,b:36}}
const imageData=render('<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><path d="'+path.toString()+'" stroke="'+color+'" stroke-width="'+w+'" stroke-linecap="round" stroke-linejoin="round" fill="'+(w?'none':color)+'"/></svg>')
return {name:['背景','残月','工坊锤','丝线','四角星'][i],id:i+1,imageData,vectorFill,vectorMask:{paths:[{open:i===3,operation:'combine',fillRule:'non-zero',knots}]},vectorStroke:{strokeEnabled:!!w,fillEnabled:!w,lineWidth:{units:'Pixels',value:w||1},lineCapType:'round',lineJoinType:'round',lineAlignment:'center',content:vectorFill,resolution:72,opacity:1}}
})
const file='MoonWorkshop-A.psd'
fs.writeFileSync(file,writePsdBuffer({width:n,height:n,children,imageData:render(svg)},{trimImageData:true,noBackground:true}))
const psd=readPsd(fs.readFileSync(file),{useImageData:true})
for(let l of psd.children)console.log(l.name,l.vectorMask.paths[0].knots.length,l.vectorMask.paths[0].open,l.vectorStroke.lineWidth,l.left,l.top,l.right,l.bottom)

let out='<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">'
for(let l of psd.children){
let {knots,open}=l.vectorMask.paths[0],pts=knots.map(k=>k.points),w=l.vectorStroke,c=l.vectorFill.color,col='rgb('+[c.r,c.g,c.b]+')'
let d='M'+pts[0].slice(2,4)
if(!open)pts.push(pts[0])
for(let j=1;j<pts.length;j++)d+='C'+pts[j-1].slice(4)+','+pts[j].slice(0,4)
out+='<path d="'+d+(open?'':'Z')+'" fill="'+(w.fillEnabled?col:'none')+'" stroke="'+(w.strokeEnabled?col:'none')+'" stroke-linejoin="'+w.lineJoinType+'" stroke-linecap="'+w.lineCapType+'" stroke-width="'+w.lineWidth.value+'"/>'
}
out+='</svg>'
let v=render(out).data,ref=psd.imageData.data
console.log('mean absolute channel error',v.reduce((a,b,i)=>a+Math.abs(b-ref[i]),0)/v.length)
fs.writeFileSync('MoonWorkshop-A.png',new Resvg(out,{fitTo:{mode:'width',value:320}}).render().asPng())
