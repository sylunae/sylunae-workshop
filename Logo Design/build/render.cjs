const {Resvg}=require('@resvg/resvg-js'),fs=require('fs')
for(const n of [1024,512,384,192,128,96,64,48,32,24,16]){
let src=fs.readFileSync(n<=32?"moon-small.svg":"moon.svg","utf8")
fs.writeFileSync("moon-"+n+".png",new Resvg(src,{fitTo:{mode:"width",value:n}}).render().asPng())
}

