import React from 'react'
import { CrashVehicle } from './CrashVehicle.jsx'
import { vehicles } from './vehicle.js'

export function Octavia(props) {
  return <CrashVehicle spec={vehicles.octavia} {...props}/>
}
