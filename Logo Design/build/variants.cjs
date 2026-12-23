const {Resvg}=require('@resvg/resvg-js'),fs=require('fs')
const base=fs.readFileSync('moon.svg','utf8'),hammer=base.match(/<g transform[\s\S]*?<\/g>/)[0]
const line='M15 60 C-2 81 34 77 58 61 C76 51 96 36 92 27'
const designs=[
['A-star',hammer,line],
['B-hammer',hammer,line],
['C-wrench','<path d="M67 30 A12 12 0 0 1 81 15 L73 23 L74 29 L80 30 L88 22 A12 12 0 0 1 73 36 L60 49 A4.3 4.3 0 0 1 54 43 Z"/>','M15 60 C-2 81 34 77 58 61 Q83 46 91 36'],
['D-anvil','<path d="M53 23 H89 Q86 32 76 33 Q71 38 79 43 V45 H58 V43 Q66 37 60 33 H53 Z"/>','M15 60 C-2 81 34 77 58 61 C74 51 87 56 92 41'],
['E-needle','<path d="M56 48 Q69 24 79 16 C87 10 94 18 87 25 Q78 34 56 48Z"/><path d="M78 25 L82 21" stroke-width="3"/>','M15 60 C-2 81 34 77 58 61 C89 41 102 23 80 23'],
['F-toolbox','<rect x="54" y="25" width="33" height="21" rx="4"/><path d="M63 25 V21 Q63 17 67 17 H74 Q78 17 78 21 V25 M54 35 H87 M70.5 33 V38"/>','M15 60 C-2 81 34 77 58 61 Q73 51 91 54']
]
const dir='Moon-II'
fs.mkdirSync(dir,{recursive:true})
let sheet=''
function png(src,n,path){fs.writeFileSync(path,new Resvg(src,{fitTo:{mode:'width',value:n}}).render().asPng())}
designs.forEach(([id,tool,thread],i)=>{
let svg=base.replace(hammer,tool).replace('M15 60 C-2 81 34 77 58 61',thread)
if(i)svg=svg.replace(/<path transform=.*\/>/,'')
fs.writeFileSync(dir+'/'+id+'.svg',svg)
for(const n of [1024,48,32])png(svg,n,dir+'/'+id+'-'+n+'.png')
sheet+='<g transform="translate('+((i%3)*104)+' '+Math.floor(i/3)*104+')">'+svg.slice(svg.indexOf('<rect'),svg.indexOf('</svg>'))+'</g>'
})
png('<svg xmlns="http://www.w3.org/2000/svg" width="308" height="204" viewBox="0 0 308 204"><rect width="308" height="204" fill="#eee"/>'+sheet+'</svg>',924,dir+'/compare.png')

let mini=''
designs.forEach(([id,tool],i)=>{
let svg=fs.readFileSync(dir+'/'+id+'.svg','utf8')
if(i<2)svg=svg.replace('<g transform','<g fill="white" stroke-width="3" transform').replace('69 31','68 30')
if(i===2)svg=svg.replace('M67 30','M67 30').replace('<path d="M67','<path fill="white" stroke-width="3" d="M67')
if(i===3)svg=svg.replace('<path d="M53','<path fill="white" stroke-width="3" d="M53')
if(i===4)svg=svg.replace('stroke-width="3"','stroke-width="4"').replace('M56 48','M57 47').replace('34 56 48','34 57 47')
if(i===5)svg=svg.replace('M54 35 H87 M70.5 33 V38','M54 35 H87').replace('Q73 51 91 54','Q73 51 91 53')
svg=svg.replace('stroke-width="2.6"','stroke-width="2.9"')
fs.writeFileSync(dir+'/'+id+'-small.svg',svg)
for(const n of [16,24,32])png(svg,n,dir+'/'+id+'-'+n+'.png')
mini+='<g transform="translate('+i*112+' 0)">'+svg.slice(svg.indexOf('<rect'),svg.indexOf('</svg>'))+'</g>'
})
png('<svg xmlns="http://www.w3.org/2000/svg" width="660" height="100" viewBox="0 0 660 100">'+mini+'</svg>',211,dir+'/small.png')
