import React, { useLayoutEffect, useRef } from 'react'
import { useProgress } from '@react-three/drei'

function drawProfile(canvas) {
  const ctx = canvas.getContext('2d')
  ctx.setTransform(2,0,0,2,0,0)
  ctx.clearRect(0,0,400,126)
  ctx.lineWidth = 1.25
  ctx.strokeStyle = '#c1dedf'
  ctx.lineJoin = 'round'
  ctx.stroke(new Path2D('M24 88 L18 80 20 63 29 58 27 49 83 43 Q114 18 149 16 Q202 11 237 21 L295 50 Q353 55 373 67 L381 86 375 94 342 96 C342 56 286 56 286 96 L117 96 C117 56 61 56 61 96 L27 93 Z M86 49 Q120 24 149 22 L166 21 162 49 Z M173 21 Q218 19 234 26 L276 50 171 49 Z M28 60 L64 62 53 69 22 67 M328 62 L365 67 374 74 346 71 Z'))
  ctx.strokeStyle = '#719399'
  ctx.lineWidth = .85
  ctx.stroke(new Path2D('M86 49 L113 69 125 88 274 88 282 58 276 50 M163 49 L166 88 M48 56 L335 58 M135 62 h12 M249 62 h12 M13 116 H388 M89 10 V120 M314 10 V120'))
  for (const x of [89,314]) {
    for (const radius of [22,16,5]) {
      ctx.beginPath()
      ctx.arc(x,94,radius,0,Math.PI*2)
      ctx.stroke()
    }
    for(let i=0;i<10;i++) {
      const angle=i*Math.PI/5
      ctx.beginPath()
      ctx.moveTo(x+5*Math.cos(angle),94+5*Math.sin(angle))
      ctx.lineTo(x+16*Math.cos(angle+.2),94+16*Math.sin(angle+.2))
      ctx.stroke()
    }
  }
}

export function LabLoader({vehicle, caption}) {
  const profile = useRef(null)
  const {active,loaded,total,progress} = useProgress()
  useLayoutEffect(()=>drawProfile(profile.current),[])
  const loading = active && total>0 && loaded<total
  return <div className="lab-loader" role="status" aria-live="polite">
    <div className="loader-content">
      <div className="loader-profile" aria-hidden="true">
        <canvas ref={profile} width="800" height="252"/>
      </div>
      <strong>{vehicle.shortLabel}</strong>
      <div className="loader-caption">
        <span>{loading ? 'Loading lab assets' : (caption || 'Preparing 3D view')}</span>
        {loading && <span>{loaded} / {total}</span>}
      </div>
      <div className="loader-track" aria-hidden="true">
        <div style={{width:loading ? Math.min(100,Math.max(0,progress))+'%' : '100%'}}/>
      </div>
    </div>
  </div>
}
