/**
 * Capture the running simulator without adding capture controls to the shipped UI.
 * Run from the project root with Chrome, ffmpeg, and playwright-core available:
 * node scripts/review-crash.mjs baseline|asset|final
 * PLAYWRIGHT_MODULE and CHROME_PATH may point at local installations.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { createServer } from 'vite'

const mode = process.argv[2]
assert(['baseline','asset','final'].includes(mode), 'Choose baseline, asset, or final')
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const output = path.resolve(process.env.REVIEW_OUTPUT || 'review')
const dimensions = {width:1280,height:720}
const offsets = {
  'Front three-quarter':[4.6,2.2,4.6],
  'Side':[0,1,6.4],
  'Overhead':[0,6.4,.005],
  'Approach':[-3.0,1.7,5.4]
}
await mkdir(output,{recursive:true})

function instrument(source,id) {
  if(id.endsWith('/InspectionCamera.jsx')){
    const marker='  const camera = useThree(state => state.camera)'
    assert(source.includes(marker))
    return source.replace(marker, marker+`
  const get = useThree(state=>state.get)
  window.reviewState=()=>({store:get(),visual:vehicleVisual.current})
  useFrame(()=>window.reviewSample?.(performance.now()),0)
`)
  }
  if(id.endsWith('/main.jsx')){
    const marker='  }, -2.5)'
    assert(source.includes(marker))
    return source.replace(marker,marker+`
  useFrame(()=> {
    if(window.reviewDepth !== undefined) crush.current = window.reviewDepth/.92
    window.reviewDepthActual = crush.current*.92
  },-2.4)
`)
  }
}

const server=await createServer({
  logLevel:'error', server:{host:'127.0.0.1',port:5225,strictPort:false,hmr:false},
  plugins:[{
    name:'crash-review-only',enforce:'pre',
    async load(id) {
      if(!process.env.BASELINE_SOURCE || (mode==='asset' && id.endsWith('/Octavia.jsx'))) return
      if(path.dirname(id.replaceAll('/','\\')).toLowerCase()!==process.cwd().toLowerCase())return
      const file=path.join(process.env.BASELINE_SOURCE,path.basename(id))
      if(existsSync(file))return readFile(file,'utf8')
    }, transform:instrument
  }]
})
let browser
const errors=[]
try{
  await server.listen()
  browser=await chromium.launch({
    executablePath:process.env.CHROME_PATH,
    channel:process.env.CHROME_PATH?undefined:'chrome',
    args:['--enable-gpu',...(process.platform==='win32'?['--use-angle=d3d11']:[]),'--disable-gpu-blocklist','--disable-background-timer-throttling']
  })
  const page=await browser.newPage({viewport:dimensions,deviceScaleFactor:1})
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(/shader error|THREE\.WebGLProgram: Shader Error/i.test(m.text()))errors.push(m.text())})
  await page.goto(server.resolvedUrls.local[0])
  await page.addStyleTag({content:'.viewport{width:1280px!important;height:720px!important;max-width:none!important}canvas{display:block}'})
  const ready=()=>page.waitForFunction(()=>document.querySelector('[role=status]')?.textContent==='Ready' && window.reviewState?.().visual,null,{timeout:90000})
  await ready()
  await page.evaluate(()=>{
    const {store}=window.reviewState()
    window.reviewGL=()=>{
      const gl=store.gl.getContext(), ext=gl.getExtension('WEBGL_debug_renderer_info')
      return {width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)}
    }
    window.manual=()=>{
      const s=window.reviewState().store
      s.setFrameloop('never')
      window.reviewTime=s.clock.elapsedTime
    }
    window.step=(dt=1/120)=>{
      const {store}=window.reviewState()
      store.advance(window.reviewTime+=dt)
    }
    window.vehicleX=()=>{
      const {visual}=window.reviewState()
      visual.updateWorldMatrix(true,false)
      return visual.matrixWorld.elements[12]
    }
    window.pose=offset=>{
      const {store}=window.reviewState()
      const x=window.vehicleX(), y=.64
      store.controls.setLookAt(x+offset[0],y+offset[1],offset[2],x,y,0,false)
      store.controls.update(0)
    }
    window.capture=(format='image/png')=>{
      const {store}=window.reviewState()
      store.gl.render(store.scene,store.camera)
      return store.gl.domElement.toDataURL(format,.9)
    }
  })
  const gpu=await page.evaluate(()=>window.reviewGL())
  assert.equal(gpu.width,1280);assert.equal(gpu.height,720)
  console.log('Renderer:',gpu)
  async function manual(){await page.evaluate(()=>window.manual())}
  async function reset(){
    await page.getByRole('button',{name:'Reset',exact:true}).evaluate(el=>el.click())
    await ready()
    await page.evaluate(()=>{delete window.reviewDepth;window.step()})
  }
  async function run(speed){
    await page.getByRole('slider',{name:/Launch speed/}).fill(String(speed))
    await page.getByRole('button',{name:/Run crash/}).evaluate(el=>el.click())
    await page.waitForFunction(()=>document.querySelector('[role=status]').textContent==='Running')
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  }
  async function capture(name,view){
    const url=await page.evaluate(offset=>{window.pose(offset);window.step(0);return window.capture()},offsets[view])
    await writeFile(path.join(output,name),Buffer.from(url.split(',')[1],'base64'))
  }
  async function surfaceClearance() {
    return page.evaluate(()=>{
      const {visual}=window.reviewState()
      visual.updateWorldMatrix(true,true)
      const point=visual.position.clone()
      let nose=-Infinity,wheelNose=-Infinity
      visual.traverse(mesh=>{
        if (!mesh.isMesh || mesh.material.transparent || !mesh.visible) return
        let wheel=false
        for(let p=mesh;p && p!==visual;p=p.parent) {
          if(/^Wheel[0-3]$/.test(p.name))wheel=true
        }
        for(let i=0;i<mesh.geometry.attributes.position.count;i++){
          mesh.getVertexPosition(i,point).applyMatrix4(mesh.matrixWorld)
          nose=Math.max(nose,point.x)
          if(wheel)wheelNose=Math.max(wheelNose,point.x)
        }
      })
      return {noseToWallMetres:5.55-nose,frontTireToWallMetres:5.55-wheelNose}
    })
  }
  async function simulate(seconds){
    await page.evaluate(count=>{for(let i=0;i<count;i++)window.step()},Math.ceil(seconds*120))
  }
  await manual()
  if(mode==='baseline'){
    await capture('baseline-intact.png','Approach')
    await run(50);await simulate(1.2)
    await capture('baseline-50.png','Approach')
  }
  if(mode==='asset'){
    const tiles=[]
    for(const [stage,depth] of [['Intact',0],['Light',.12],['Medium',.45],['Severe',.92]]){
      for(const view of ['Front three-quarter','Side','Overhead']){
        const tile=await page.evaluate(({depth,offset})=>{
          window.reviewDepth=depth;window.step();window.pose(offset);window.step()
          return window.capture('image/jpeg')
        },{depth,offset:offsets[view]})
        tiles.push({stage,view,tile})
      }
    }
    const sheet=await page.evaluate(async tiles=>{
      const c=document.createElement('canvas');c.width=1440;c.height=4*300
      const ctx=c.getContext('2d');ctx.fillStyle='#17272a';ctx.fillRect(0,0,c.width,c.height)
      for(const [i,{tile,view,stage}] of tiles.entries()){
        const img=new Image();img.src=tile;await img.decode()
        const x=i%3*480,y=Math.floor(i/3)*300
        ctx.drawImage(img,x,y,480,270)
        ctx.fillStyle='#fff';ctx.font='17px Arial';ctx.fillText(stage+'   /   '+view,x+10,y+291)
      }
      return c.toDataURL('image/jpeg',.94)
    },tiles)
    await writeFile(path.join(output,'octavia-stages.jpg'),Buffer.from(sheet.split(',')[1],'base64'))
    await reset()
  }

  async function clip(speed=50){
    const encoder=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate','30','-vcodec','mjpeg','-i','pipe:0','-an','-c:v','libx264','-preset','fast','-crf','19','-pix_fmt','yuv420p','-movflags','+faststart',path.join(output,mode==='asset'?'octavia-50-study.mp4':'crash-'+speed+'.mp4')],{stdio:['pipe','ignore','inherit'],windowsHide:true})
    const closed=once(encoder,'close')
    await run(speed)
    const leadIn=Math.max(0,9.3/(speed/3.6)-.68)
    if(leadIn>0)await simulate(leadIn)
    for(let i=0;i<132;i++){
      const frame=await page.evaluate(({i,offset})=>{
        // Hold the opening and closing shots. Each moving frame is one real
        // 120 Hz physics step, presented at 30 fps for quarter-speed review.
        if(i>=8 && i<115)window.step()
        window.pose(offset)
        return window.capture('image/jpeg')
      },{i,offset:mode==='asset'?[.4,1.35,5.7]:offsets.Approach})
      if(!encoder.stdin.write(Buffer.from(frame.split(',')[1],'base64')))await once(encoder.stdin,'drain')
    }
    encoder.stdin.end();assert.equal((await closed)[0],0)
  }
  const controlsOnly=process.argv.includes('--controls-only')
  if(!controlsOnly && (mode==='asset'||mode==='final'))await clip()
  if(mode==='final'){
    const runs=[]
    for(const speed of controlsOnly?[]:[10,50,120]){
      await reset()
      if(speed===50)await capture('final-intact.png','Approach')
      if(speed===50) { await run(speed);await simulate(9.4/(speed/3.6)+.6) }
      else await clip(speed)
      await page.getByText('Barrier contact · Front bumper',{exact:true}).waitFor()
      const metrics=await page.locator('.metrics dd').allTextContents()
      assert(Math.abs(parseFloat(metrics[1])-speed)<.2)
      const depth=await page.evaluate(()=>window.reviewDepthActual)
      assert(depth>0 && depth<=.921)
      await capture('final-'+speed+'.png','Approach')
      if(speed===120){
        await capture('final-120-side.png','Side')
        await capture('final-120-overhead.png','Overhead')
      }
      runs.push({speed,metrics,depth,...await surfaceClearance()})
    }
    if (!controlsOnly && existsSync(path.join(output,'baseline-50.png'))) {
      const images=[]
      for (const name of ['baseline-intact','baseline-50','final-intact','final-50']) {
        const bytes=await readFile(path.join(output,name+'.png'))
        images.push('data:image/png;base64,'+bytes.toString('base64'))
      }
      const paired=await page.evaluate(async urls=>{
        const sheet=document.createElement('canvas')
        sheet.width=1440;sheet.height=2*435
        const ctx=sheet.getContext('2d')
        ctx.fillStyle='#17272a';ctx.fillRect(0,0,sheet.width,sheet.height)
        const labels=['Original lab  /  Intact','Original lab  /  50 km/h','Rebuilt lab  /  Intact','Rebuilt lab  /  50 km/h']
        for(const [i,url] of urls.entries()){
          const pic=new Image();pic.src=url;await pic.decode()
          const x=(i%2)*720,y=Math.floor(i/2)*435
          ctx.drawImage(pic,x,y,720,405);ctx.fillStyle='#fff';ctx.font='17px Arial'
          ctx.fillText(labels[i],x+12,y+426)
        }
        return sheet.toDataURL('image/jpeg',.94)
      },images)
      await writeFile(path.join(output,'lab-comparison.jpg'),Buffer.from(paired.split(',')[1],'base64'))
    }
    await reset()
    assert.equal(await page.evaluate(()=>window.reviewDepthActual),0)
    await page.getByLabel('Battery X-ray').check()
    await page.keyboard.press('6')
    await page.getByText('Illustrative battery pack',{exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:/Underbody$/}).getAttribute('aria-pressed'),'true')
    await page.locator('canvas').scrollIntoViewIfNeeded()
    const module=await page.evaluate(()=>{
      for(let i=0;i<100;i++)window.step()
      const {visual,store}=window.reviewState()
      const pack=[]
      visual.traverse(o=>{if(/^Module /.test(o.userData.label||''))pack.push(o)})
      if(pack.length!==12)throw Error('Expected 12 selectable modules')
      // Look down on the pack so the thin enclosure base cannot obscure it.
      const part=pack.find(p=>p.userData.label==='Module B2')
      window.pose([0,4,.001]);window.step(0)
      const q=part.getWorldPosition(part.position.clone()).project(store.camera)
      const r=store.gl.domElement.getBoundingClientRect()
      return {x:r.x+(q.x+1)*r.width/2,y:r.y+(1-q.y)*r.height/2}
    })
    assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.tagName,module),'CANVAS','Module coordinates must land on canvas')
    await page.mouse.dblclick(module.x,module.y)
    await page.getByText(/Illustrative battery pack · Module B2/).waitFor({timeout:8000})
    await page.keyboard.press('f')
    await page.getByLabel('Battery X-ray').uncheck()
    await page.keyboard.press('r')
    await page.getByRole('button',{name:'Follow',exact:true}).evaluate(el=>el.click())
    const followDrift=await page.evaluate(()=>{
      window.pose([0,1.15,6])
      const s=window.reviewState().store
      const cameraX=s.camera.position.x
      return {cameraX,vehicleX:window.vehicleX()}
    })
    await run(50);await simulate(.30)
    assert(await page.evaluate(start=>{
      const {store}=window.reviewState()
      const dx=window.vehicleX()-start.vehicleX
      return dx>2 && Math.abs(store.camera.position.x-start.cameraX-dx)<.003
    },followDrift),'Follow must preserve the camera-to-vehicle offset during motion')
    await reset()
    await page.getByLabel('Edit collider wireframes').check()
    await page.getByRole('combobox').selectOption('battery')
    await page.getByRole('slider',{name:/X position/}).press('End')
    await run(50);await simulate(1.2)
    const diagnostic=await page.evaluate(()=>({phase:document.querySelector('[role=status]').textContent,contacts:[...document.querySelectorAll('p')].map(p=>p.textContent).filter(t=>t.includes('Barrier contact')),x:window.vehicleX(),depth:window.reviewDepthActual,slider:document.querySelectorAll('.collider-editor input[type=range]')[3].value}))
    console.log('Battery-first test',diagnostic)
    await page.getByText('Barrier contact · Battery pack',{exact:true}).waitFor({timeout:4000})
    assert.equal(await page.evaluate(()=>window.reviewDepthActual),0)
    await reset()
    await page.getByRole('button',{name:'Restore region'}).evaluate(el=>el.click())
    await page.getByLabel('Edit collider wireframes').uncheck()
    await page.evaluate(()=>{const s=window.reviewState().store;s.setFrameloop('always');s.invalidate()})
    await page.locator('canvas').scrollIntoViewIfNeeded()
    await page.waitForTimeout(700)
    // Wall-clock frame intervals include presentation/scheduling overhead.
    // Warm up before the orbital sample, then collect a separate live crash run.
    const timings=async (orbit,frames)=>page.evaluate(({orbit,frames})=>new Promise(resolve=>{
      const samples=[];let prev
      function measure(t){
        if(prev!==undefined)samples.push(t-prev)
        prev=t
        if(orbit)window.reviewState().store.controls.rotate(.007,0,false)
        if(samples.length<frames)return
        delete window.reviewSample
        resolve(samples)
      }
      window.reviewSample=measure
    }),{orbit,frames})
    const orbit=await timings(true,120)
    await page.getByRole('slider',{name:/Launch speed/}).fill('50')
    await page.locator('canvas').scrollIntoViewIfNeeded()
    const crashPromise=timings(false,90)
    await page.getByRole('button',{name:/Run crash/}).evaluate(el=>el.click())
    const crash=await crashPromise
    const summarize=values=>{
      const v=values.slice().sort((a,b)=>a-b),avg=v.reduce((a,b)=>a+b)/v.length
      return {frames:v.length,meanMs:+avg.toFixed(2),p50Ms:+v[Math.floor(v.length*.5)].toFixed(2),p95Ms:+v[Math.floor(v.length*.95)].toFixed(2),meanFps:+(1000/avg).toFixed(1)}
    }
    const report={...gpu,runs,checks:['camera shortcuts','module B2 double-click and focus','independent X-ray','Follow offset measured during motion','repeated reset','battery-first contact leaves frontal damage at zero'],performance:{orbit:summarize(orbit),crash:summarize(crash)}}
    console.log(report)
    await writeFile(path.join(output,'review-results.json'),JSON.stringify(report,null,2)+'\n')
  }
  assert.deepEqual(errors,[])
  console.log(mode,'review complete')
}finally{
  await browser?.close()
  await server.close()
}








