import React, { useEffect, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { Volume2, VolumeX } from 'lucide-react'

export function CrashAudio({audio,body,truckBody,hasTruck}) {
  useFrame(({camera})=>audio.frame(camera,body.current,hasTruck ? truckBody.current : null))
  return null
}

export function SoundControls({audio,vehicle}) {
  const [settings,setSettings]=useState(audio.settings)
  const [open,setOpen]=useState(false)
  const panel=useRef()
  const Speaker=settings.muted ? VolumeX : Volume2

  useEffect(()=>audio.prepare(vehicle),[audio,vehicle])
  useEffect(()=>{
    audio.apply(settings)
    try { localStorage.setItem('evc.sound',JSON.stringify(settings)) } catch {}
  },[audio,settings])

  useEffect(()=>{
    function activate(event) {
      audio.unlock()
      if (!panel.current.contains(event.target)) setOpen(false)
    }
    function key(event) {
      if (event.key==='Escape') setOpen(false)
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey ||
          event.target.matches('input:not([type=range]),textarea,select,[contenteditable]')) return
      if (event.key.toLowerCase()==='m') {
        audio.unlock()
        setSettings(old=>({...old,muted:!old.muted}))
      }
    }
    window.addEventListener('pointerdown',activate)
    window.addEventListener('keydown',key)
    return ()=>{
      window.removeEventListener('pointerdown',activate)
      window.removeEventListener('keydown',key)
      audio.dispose()
    }
  },[audio])

  return <div className="sound-controls" ref={panel}>
    <button className="header-quality-btn" aria-label="Sound settings" aria-expanded={open}
      onClick={()=>{audio.unlock(); setOpen(!open)}}>
      <Speaker size={15} aria-hidden="true"/><span>{settings.muted?'Muted':'Sound'}</span>
    </button>
    {open && <section className="sound-panel" aria-label="Sound mixer">
      <div className="sound-row"><strong>Sound</strong>
        <button aria-pressed={settings.muted} onClick={()=>setSettings({...settings,muted:!settings.muted})}>
          {settings.muted?'Unmute':'Mute'} <kbd>M</kbd>
        </button>
      </div>
      <div className="sound-profiles">
        {['Realistic','Cinematic'].map(profile=><button key={profile} aria-pressed={settings.profile===profile}
          onClick={()=>setSettings({...settings,profile})}>{profile}</button>)}
      </div>
      {['master','vehicle','impact','environment'].map(name=><label key={name}>
        <span className="sound-row">{name==='environment' ? 'Hall reverb' : name}<output>{settings[name]}%</output></span>
        <input aria-label={name==='environment' ? 'Hall reverb' : name+' volume'} type="range" min="0" max="100" value={settings[name]}
          onChange={event=>setSettings({...settings,[name]:Number(event.target.value)})}/>
      </label>)}
    </section>}
  </div>
}
