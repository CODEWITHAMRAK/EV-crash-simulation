import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { CanvasTexture, Object3D, SRGBColorSpace } from 'three'
import { Surface } from './graphics.jsx'

// Shared boxes with one draw per finish, including the gantry, panel seams,
// strip lights and all floor tick marks. Dimensions are full metres.
function Batch({parts,color,metalness=0,roughness=.6,emissive=0,shadow=false,matRef=null}) {
  const ref=useRef()
  useLayoutEffect(()=>{
    const instance=new Object3D()
    parts.forEach(([x,y,z,w,h,d,rx=0,ry=0,rz=0],i)=>{
      instance.position.set(x,y,z)
      instance.scale.set(w,h,d)
      instance.rotation.set(rx,ry,rz)
      instance.updateMatrix()
      ref.current.setMatrixAt(i,instance.matrix)
    })
    ref.current.instanceMatrix.needsUpdate=true
    ref.current.computeBoundingSphere()
  },[parts])
  return <instancedMesh ref={ref} args={[undefined,undefined,parts.length]} castShadow={shadow} receiveShadow>
    <boxGeometry/><meshStandardMaterial ref={matRef} color={color} metalness={metalness} roughness={roughness}
      emissive={emissive?color:'black'} emissiveIntensity={emissive}/>
  </instancedMesh>
}

const steel=[],joints=[],wallSeams=[],diffusers=[],housings=[],lane=[],safety=[],sill=[],windowFrames=[],benches=[]
for (let x=-42;x<=42;x+=6) {
  steel.push([x,8.48,0,.22,.55,35.7],[x,8.18,0,.44,.06,35.7])
  for (const s of [-1,1]) {
    steel.push([x,4.2,s*17.7,.32,8.4,.34],[x,.17,s*17.7,.64,.34,.66])
    housings.push([x,7.88,s*4.3,3.9,.16,1.12])
    diffusers.push([x,7.785,s*4.3,3.8,.035,1.02])
    for (const dx of [-1.65,1.65]) steel.push([x+dx,8.13,s*4.3,.03,.45,.03])
    for (let level=1.3;level<8.5;level+=1.25) wallSeams.push([x,level,s*17.87,6,.016,.018])
    wallSeams.push([x+3,4.5,s*17.87,.014,9,.018])
  }
}
for (let x=-45;x<=45;x+=5) joints.push([x,.001,0,.014,.001,35.98])
for (let z=-15;z<=15;z+=5) joints.push([0,.001,z,95.98,.001,.014])
for (const s of [-1,1]) {
  lane.push([2,.004,s*2.18,76,.002,.047])
  safety.push([2,.005,s*2.29,76,.002,.026])
  sill.push([0,.105,s*17.79,96,.21,.1],[s*47.82,.105,0,.1,.21,36])
}
for (let x=-17;x<=14;x+=.25) {
  const length=x%1===0?.30:.105
  lane.push([x,.004,2.12-length/2,.018,.002,length])
}
// Overhead ceiling-hung photometric strobe gantries above the impact zone
const strobeHousings=[],strobeFaces=[],bollards=[],curbYellow=[],screens=[],fiducials=[]
for (const x of [-1, 2.5, 5.5]) {
  steel.push([x, 6.45, 0, .18, .18, 6.8])
  for (const s of [-1, 1]) {
    steel.push([x, 7.35, s*3.1, .07, 1.85, .07])
    strobeHousings.push([x, 6.26, s*1.5, 1.4, .16, .42])
    strobeFaces.push([x, 6.17, s*1.5, 1.28, .025, .32])
  }
}
// Observation gallery protective bollards & perimeter curb safety markers
for (let x=-8.5; x<=4.7; x+=2.2) {
  bollards.push([x, .42, -10.35, .11, .84, .11])
  curbYellow.push([x, .82, -10.35, .118, .14, .118])
}
for (let x=-44; x<=44; x+=4) {
  for (const s of [-1, 1]) curbYellow.push([x, .22, s*17.78, 1.6, .04, .11])
}
for (let z=-14; z<=14; z+=4) {
  for (const s of [-1, 1]) curbYellow.push([s*47.80, .22, z, .11, .04, 1.6])
}
// Floor fiducial calibration markers around impact zone
for (const x of [-5, 0, 5]) {
  for (const s of [-1, 1]) {
    curbYellow.push([x, .003, s*2.85, .28, .002, .28])
    fiducials.push([x+.07, .004, s*2.85-.07, .14, .002, .14], [x-.07, .004, s*2.85+.07, .14, .002, .14])
  }
}
// A recessed instrument room has actual depth behind the glazing.
for(let x=-9;x<=5;x+=2) windowFrames.push([x,2.0,-10.95,.08,2.05,.15])
windowFrames.push([-2,1,-10.95,14.12,.12,.19],[-2,3,-10.95,14.12,.12,.19])
for (let x=-8;x<=4;x+=3) {
  benches.push([x,1.35,-12.4,2.4,.08,.8],[x,1.67,-12.55,.77,.39,.09],[x,1.43,-12.55,.10,.20,.08])
  screens.push([x,1.67,-12.502,.70,.33,.012])
}

function PrintedSign({text,position,width,height,face='#1c3138',ink='#eff4ee',rotation=[0,0,0]}) {
  const map=useMemo(()=>{
    const c=document.createElement('canvas')
    c.width=1024;c.height=Math.max(80,Math.round(1024*height/width))
    const ctx=c.getContext('2d')
    ctx.fillStyle=face;ctx.fillRect(0,0,c.width,c.height)
    ctx.fillStyle=ink;ctx.font='600 '+Math.round(c.height*.64)+'px Arial'
    ctx.textAlign='center';ctx.textBaseline='middle'
    ctx.fillText(text,c.width/2,c.height*.53,c.width*.92)
    const t=new CanvasTexture(c);t.colorSpace=SRGBColorSpace;return t
  },[text,width,height,ink,face])
  useEffect(()=>()=>map.dispose(),[map])
  return <mesh position={position} rotation={rotation}><planeGeometry args={[width,height]}/>
    <meshStandardMaterial map={map} roughness={.68}/></mesh>
}

const tripodLegs=[0,2*Math.PI/3,4*Math.PI/3]
function CameraRig({position,yaw}) {
  return <group position={position} rotation={[0,yaw,0]}>
    {tripodLegs.map(a=><group key={a} rotation={[0,a,0]}>
      <mesh position={[0,.70,.21]} rotation={[-.28,0,0]} castShadow>
        <cylinderGeometry args={[.025,.036,1.45,10]}/><meshStandardMaterial color="#424e51" metalness={.65} roughness={.4}/>
      </mesh>
      <mesh position={[0,.025,.417]}><cylinderGeometry args={[.055,.07,.05,12]}/><meshStandardMaterial color="#22282a"/></mesh>
    </group>)}
    <Batch color="#36454a" metalness={.56} parts={[[0,1.4,0,.19,.09,.17],[0,1.51,-.04,.1,.16,.15],[0,1.68,0,.27,.25,.39]]}/>
    <Batch color="#dbb168" parts={[[0,1.68,.205,.25,.21,.035]]}/>
    <mesh position={[0,1.68,.30]} rotation={[Math.PI/2,0,0]}>
      <cylinderGeometry args={[.093,.082,.18,24]}/><meshStandardMaterial color="#20272b" roughness={.3}/>
    </mesh>
    <mesh position={[0,1.68,.397]} rotation={[Math.PI/2,0,0]}>
      <cylinderGeometry args={[.072,.071,.012,24]}/><meshStandardMaterial color="#263d50" metalness={.78} roughness={.1}/>
    </mesh>
  </group>
}

export function Barrier({ mode = 'full' }) {
  // Local front face x=-.45 coincides with the Rapier contact plane (world x=5.55).
  const fullAnchors = useMemo(() => [-1.55,-.78,0,.78,1.55].flatMap(z => [-.85,.85].map(y => [y,z])), [])
  const offsetAnchors = useMemo(() => [-1.92,-1.42,-.92,-.42].flatMap(z => [-.85,.85].map(y => [y,z])), [])

  if (mode === 'offset') {
    return <>
      <Surface asset="bay_floor" size={[.84,2.10,2.0]} position={[.03,0,-1.18]} tile={2.4} color="#a4aaab"/>
      <Surface asset="impact_plate" size={[.06,2.05,1.94]} position={[-.419,0,-1.18]} tile={3.1} metal/>
      {offsetAnchors.map(([y,z]) => <mesh key={y+','+z} position={[-.45,y,z]} rotation={[0,0,Math.PI/2]}>
        <cylinderGeometry args={[.038,.038,.002,6]}/><meshStandardMaterial color="#303d42" metalness={.7}/>
      </mesh>)}
      <Batch color="#e8b635" parts={[[-.4485,0,-2.12,.003,1.92,.046],[-.4485,0,-.21,.003,1.92,.055]]}/>
      <PrintedSign text="40%" position={[-.451,.58,-1.82]} rotation={[0,-Math.PI/2,0]} width={.36} height={.22}/>
      <PrintedSign text="OFFSET  40%" position={[.02,.62,-.177]} width={.75} height={.14}/>
    </>
  }

  if (mode === 'pole') {
    return <>
      <Surface asset="bay_floor" size={[.56,2.10,1.6]} position={[.17,0,0]} tile={2.4} color="#a4aaab"/>
      <Surface asset="bay_floor" size={[.72,.12,1.2]} position={[-.09,-.99,0]} tile={2.4} color="#768184"/>
      <mesh position={[-.30,0,0]} castShadow receiveShadow>
        <cylinderGeometry args={[.15,.15,2.08,28]}/>
        <meshStandardMaterial color="#3d494e" metalness={.76} roughness={.36}/>
      </mesh>
      {[-.55,.55].map(y => <mesh key={y} position={[-.30,y,0]}>
        <cylinderGeometry args={[.153,.153,.11,28]}/>
        <meshStandardMaterial color="#e8b635" roughness={.48} metalness={.15}/>
      </mesh>)}
      <Batch color="#303d42" metalness={.65} parts={[[-.20,-.36,0,.20,.08,.12],[-.20,.36,0,.20,.08,.12]]}/>
      <PrintedSign text="POLE  01" position={[-.111,.62,0]} rotation={[0,-Math.PI/2,0]} width={.62} height={.16}/>
    </>
  }

  const fullMesh = <>
    <Surface asset="bay_floor" size={[.84,2.10,3.6]} position={[.03,0,0]} tile={2.4} color="#a4aaab"/>
    <Surface asset="impact_plate" size={[.06,2.05,3.54]} position={[-.419,0,0]} tile={3.1} metal/>
    {fullAnchors.map(([y,z])=><mesh key={y+','+z} position={[-.45,y,z]} rotation={[0,0,Math.PI/2]}>
      <cylinderGeometry args={[.038,.038,.002,6]}/><meshStandardMaterial color="#303d42" metalness={.7}/>
    </mesh>)}
    <Batch color="#e8b635" parts={[-1,1].map(s=>[-.4485,0,s*1.72,.003,1.92,.046])}/>
    <PrintedSign text="01" position={[-.451,.58,-1.42]} rotation={[0,-Math.PI/2,0]} width={.32} height={.22}/>
    <PrintedSign text="IMPACT BLOCK  01" position={[.02,.62,1.803]} width={.75} height={.14}/>
  </>

  if (mode === 'angled30') {
    return <group position={[-.45,0,0]} rotation={[0,-Math.PI/6,0]}>
      <group position={[.45,0,0]}>{fullMesh}</group>
    </group>
  }

  return fullMesh
}

export function CrashHall({ underbody, impactStamp = 0 }) {
  const strobeMat = useRef()
  const lastStamp = useRef(0)
  const flashAge = useRef(99)

  useFrame((_, delta) => {
    if (impactStamp !== lastStamp.current) {
      lastStamp.current = impactStamp
      if (impactStamp > 0) flashAge.current = 0
    }
    if (strobeMat.current) {
      flashAge.current += delta
      strobeMat.current.emissiveIntensity = flashAge.current < .25 ? 2.2 + 5.0 * Math.exp(-flashAge.current * 22) : 2.2
    }
  })

  return <>
    {!underbody && <>
      <Surface asset="bay_floor" size={[96,.2,36]} position={[0,-.1,0]} tile={2.6} floor/>
      <Batch parts={joints} color="#6f7678"/>
      <Batch parts={lane} color="#eceee9"/><Batch parts={safety} color="#d4ac3d"/>
      {[-10,-5,0,5].map(x=><PrintedSign key={x} text={(5-x)+' m'} position={[x,.006,2.51]} rotation={[-Math.PI/2,0,0]} width={.52} height={.24} face="#7b8485"/>)}
    </>}
    <Surface asset="factory_wall" size={[96,9,.22]} position={[0,4.5,-18]} tile={4.2} color="#cfd6d7" roughness={.82} shadow={false}/>
    <Surface asset="factory_wall" size={[96,9,.22]} position={[0,4.5,18]} tile={4.2} color="#cfd6d7" roughness={.82} shadow={false}/>
    <Surface asset="factory_wall" size={[.22,9,36]} position={[-48,4.5,0]} tile={4.2} color="#cfd6d7" roughness={.82} shadow={false}/>
    <Surface asset="factory_wall" size={[.22,9,36]} position={[48,4.5,0]} tile={4.2} color="#cfd6d7" roughness={.82} shadow={false}/>
    <Surface asset="smooth_concrete_floor" size={[96,.22,36]} position={[0,9,0]} tile={6} color="#929ea2" roughness={.88} shadow={false}/>
    <Batch parts={wallSeams} color="#737f82"/>
    <Batch parts={sill} color="#697980"/>
    <Batch parts={steel} color="#687982" metalness={.46}/>
    <Batch parts={housings} color="#4e5c62" metalness={.52}/>
    <Batch parts={diffusers} color="#f5f9ff" emissive={2.2}/>
    <Batch parts={strobeHousings} color="#344248" metalness={.58}/>
    <Batch parts={strobeFaces} color="#f4faff" emissive={2.2} matRef={strobeMat}/>
    <Batch parts={bollards} color="#3b494e" metalness={.45}/>
    <Batch parts={curbYellow} color="#e8b635" roughness={.55}/>
    <Batch parts={fiducials} color="#1a2629" roughness={.65}/>
    <Batch parts={screens} color="#39c2b8" emissive={2.2}/>
    <Batch parts={[[-2,.50,-11,14.3,1,.25],[-2,3.36,-11,14.3,.7,.25],[-9.1,1.85,-13.5,.25,3.7,5],[5.1,1.85,-13.5,.25,3.7,5],[-2,3.68,-13.45,14.4,.12,5.2]]} color="#b5bec0"/>
    <Batch parts={[[-2,1.8,-16.1,14.4,3.7,.19]]} color="#53666d"/>
    <Batch parts={benches} color="#38474e"/>
    <Batch parts={windowFrames} color="#33464d" metalness={.58}/>
    <mesh position={[-2,2,-10.97]}><boxGeometry args={[14,2,.022]}/>
      <meshPhysicalMaterial color="#70929f" transparent opacity={.28} depthWrite={false} metalness={.15} roughness={.08} clearcoat={1} clearcoatRoughness={.05}/>
    </mesh>
    <PrintedSign text="01   /   FRONTAL IMPACT" position={[-2,3.34,-10.856]} width={5} height={.48}/>
    <CameraRig position={[2.8,0,-4.25]} yaw={.42}/><CameraRig position={[-4.9,0,-4.8]} yaw={1.08}/>
  </>
}

