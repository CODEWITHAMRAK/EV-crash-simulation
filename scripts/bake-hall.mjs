/** Capture a linear HDR cube at the impact zone, convert it to an equirectangular
 * Radiance probe and bundle it. The capture uses the actual static R3F scene.
 * CHROME_PATH and PLAYWRIGHT_MODULE may reference local installations.
 */
import {writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {createServer} from 'vite'
const require=createRequire(import.meta.url)
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const server=await createServer({logLevel:'error',server:{host:'127.0.0.1',port:5216,hmr:false},plugins:[{
  name:'offline-hall-probe',enforce:'pre',
  transform(src,id){
    if(!id.endsWith('/graphics.jsx')) return
    return "import * as ProbeThree from 'three'\n"+src
      .replace('export function HallLighting() {','export function HallLighting() { const state=useThree(); window.bakeHall={state,T:ProbeThree};')
      .replace('<ReflectionProbe/>','{null}')
  }
}]})
let browser
try{
  await server.listen()
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--enable-gpu','--use-angle=d3d11','--disable-gpu-blocklist']})
  const page=await browser.newPage()
  await page.goto(server.resolvedUrls.local[0])
  await page.getByText('Ready',{exact:true}).waitFor({timeout:120000})
  const encoded=await page.evaluate(()=>{
    const {state:{scene,gl},T}=window.bakeHall
    const car=scene.getObjectByName('Vehicle exterior')
    if(!car)throw Error('Missing car capture exclusion')
    car.visible=false
    const cube=new T.WebGLCubeRenderTarget(256,{type:T.HalfFloatType})
    const capture=new T.CubeCamera(.05,90,cube)
    capture.position.set(2.8,1,0)
    capture.update(gl,scene)
    const target=new T.WebGLRenderTarget(1024,512,{type:T.UnsignedByteType})
    const converter=new T.Scene()
    converter.add(new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
      uniforms:{probe:{value:cube.texture}},
      vertexShader:'varying vec2 tex; void main(){tex=uv; gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:`varying vec2 tex; uniform samplerCube probe;
      void main(){
        float lat=(tex.y-.5)*3.14159265, lon=(tex.x-.5)*6.2831853;
        vec3 rgb=textureCube(probe,vec3(cos(lat)*cos(lon),sin(lat),cos(lat)*sin(lon))).rgb;
        float e=ceil(log2(max(max(rgb.r,rgb.g),max(rgb.b,1e-8))));
        gl_FragColor=vec4(rgb*exp2(-e)*256./255.,(128.+e)/255.);
      }` })))
    gl.setRenderTarget(target)
    gl.render(converter,new T.Camera())
    const data=new Uint8Array(1024*512*4)
    gl.readRenderTargetPixels(target,0,0,1024,512,data)
    const bytes=[]
    // Legal literal Radiance RLE runs; decodes with standard HDR readers.
    for(let y=511;y>=0;y--){
      bytes.push(2,2,4,0)
      for(let channel=0;channel<4;channel++)
        for(let x=0;x<1024;x+=128){
          bytes.push(128)
          for(let i=x;i<x+128;i++)bytes.push(data[(y*1024+i)*4+channel])
        }
    }
    let binary=''
    for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.slice(i,i+8192))
    return btoa(binary)
  })
  await writeFile('public/materials/impact-bay.hdr',Buffer.concat([Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 512 +X 1024\n'),Buffer.from(encoded,'base64')]))
  console.log('Saved the 1024 x 512 impact-zone HDR probe')
}finally{await browser?.close();await server.close()}
