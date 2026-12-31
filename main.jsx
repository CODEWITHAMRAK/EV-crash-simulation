import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Canvas, useFrame } from "@react-three/fiber";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import { ACESFilmicToneMapping } from "three";
import {
    Box,
    Camera,
    HelpCircle,
    Play,
    RotateCcw,
    Sparkles,
} from "lucide-react";
import { InspectionCamera, BatteryPack, views } from "./InspectionCamera.jsx";
import { DigitPop, MotionToggle, SlidingTabs, TextSwap } from "./MotionUI.jsx";
import {
    Physics,
    RigidBody,
    CuboidCollider,
    CylinderCollider,
    useAfterPhysicsStep,
    useBeforePhysicsStep,
} from "@react-three/rapier";
import { HallLighting, PostEffects } from "./graphics.jsx";
import { CrashHall, Barrier } from "./CrashHall.jsx";
import { RubberMarks, SkidTrails, UnderbodyShade } from "./TrackDetails.jsx";
import { ImpactEffects } from "./ImpactEffects.jsx";
import { LabLoader } from "./LabLoader.jsx";
import { AudioEngine } from "./AudioEngine.js";
import { CrashAudio, SoundControls } from "./CrashAudio.jsx";
import { CrashVehicle } from "./CrashVehicle.jsx";
import { Truck as TruckMesh, truckDimensions } from "./Truck.jsx";
import { PostCrashInspector } from "./PostCrashInspector.jsx";
import { CrashAssistant } from "./CrashAssistant.jsx";
import { TutorialTour, hasSeenTutorial } from "./TutorialTour.jsx";
import { buildCrashContext } from "./mimoClient.js";
import { buildVehicleRegions, vehicles } from "./vehicle.js";
import {
    maxCrush,
    maxSideCrush,
    maxRearCrush,
    physicsStep,
    tireRadius,
    crashScenarios,
    launchPositions,
    createCrushState,
    sampleBarrierContact,
    sampleTruckCarContact,
    stepBarrierCrush,
    computeSuspensionForces,
    computeTruckSuspension,
    computeBatteryImpact,
    computeBatteryModules,
    summarizeCarDamage,
    frontWheelSetback,
    effectiveInvMassAlongAxis,
} from "./crushResponse.js";
import "./style.css";

function overlapsBarrier(r, scenarioId) {
    if (r.y + r.height / 2 <= 0 || r.y - r.height / 2 >= 2.1) return false;
    const s = crashScenarios[scenarioId] || crashScenarios.full;
    if (s.id === "pole") return Math.abs(r.z) < s.radius + r.width / 2;
    if (s.kind === "frontal-angled") return true;
    return r.z - r.width / 2 <= s.zMax && r.z + r.width / 2 >= s.zMin;
}

function Vehicle({
    launch,
    audio,
    vehicleId = "octavia",
    phase,
    launchSpeed,
    scenarioId,
    onTelemetry,
    onImpact,
    onReady,
    body,
    truckBody,
    vehicleVisual,
    view,
    xray,
    pick,
    selected,
    regions,
    editing,
    crush,
    wheelStates,
    hoodPop,
    batteryImpact,
}) {
    const vehicleSpec = vehicles[vehicleId] || vehicles.octavia;
    const scenario = crashScenarios[scenarioId] || crashScenarios.full;
    const launched = useRef(false);
    const crushState = useRef(createCrushState());
    const pendingPostImpulse = useRef(null);
    const colliders = useRef(new Map());
    const sensorsActive = useRef(false);
    const sensorsRestored = useRef(false);
    const impactRecorded = useRef(false);
    const batteryDirectHit = useRef(false);

    const beforeVx = useRef(0);
    const beforeVz = useRef(0);
    const impactSpeed = useRef(null);
    const minVxAfterImpact = useRef(Infinity);
    const peakDeceleration = useRef(0);
    const peakPitchDeg = useRef(0);
    const peakYawDeg = useRef(0);
    const hoodMotion = useRef({ angle: 0, vel: 0 });

    const activeRegionIds = scenario.hasTruck
        ? [
              "front",
              "front-zone",
              "left",
              "battery",
              "right",
              "cabin",
              "rear-zone",
              "rear",
          ]
        : ["front", "front-zone"];

    const crushRegions = regions.filter((r) => activeRegionIds.includes(r.id));
    const leading = regions
        .filter((r) => overlapsBarrier(r, scenarioId))
        .sort((a, b) => {
            if (scenario.kind === "rear-truck")
                return a.x - a.length / 2 - (b.x - b.length / 2);
            if (scenario.kind === "side-truck")
                return b.z + b.width / 2 - (a.z + a.width / 2);
            return b.x + b.length / 2 - (a.x + a.length / 2);
        })[0];

    function recordContact(region, {other, manifold}) {
        const otherName = other.rigidBodyObject?.name;
        if (
            launched.current &&
            (otherName === "barrier" || otherName === "truck" || otherName === "wall")
        ) {
            impactRecorded.current = true;
            if (region.id === "battery" && otherName !== "wall") {
                batteryDirectHit.current = true;
            }
            const wall = otherName === "wall";
            const point = manifold?.numSolverContacts() ? manifold.solverContactPoint(0) : body.current.translation();
            const otherVelocity = other.rigidBody?.linvel();
            const relativeX = beforeVx.current - (otherVelocity?.x ?? 0);
            const relativeZ = beforeVz.current - (otherVelocity?.z ?? 0);
            const normal = manifold?.normal();
            const speed = normal ? Math.abs(relativeX * normal.x + relativeZ * normal.z)
                : Math.hypot(relativeX, relativeZ);
            onImpact(wall ? `Lab wall (${region.label})` : region.label, { point, wall, speed });
        }
    }

    function compressColliders(depth) {
        if (scenario.kind === "side-truck") {
            const rightCol = colliders.current.get("right");
            const rightReg = crushRegions.find((r) => r.id === "right");
            if (rightCol && rightReg) {
                const halfW = Math.max(0.03, (rightReg.width - depth * 0.45) / 2);
                rightCol.setHalfExtents({ x: rightReg.length / 2, y: rightReg.height / 2, z: halfW });
                rightCol.setTranslationWrtParent({ x: rightReg.x, y: rightReg.y, z: rightReg.z - depth * 0.85 });
            }
            const cabCol = colliders.current.get("cabin");
            const cabReg = crushRegions.find((r) => r.id === "cabin");
            if (cabCol && cabReg && depth > 0.08) {
                const trim = depth * 0.55;
                const halfW = Math.max(0.15, (cabReg.width - trim) / 2);
                cabCol.setHalfExtents({ x: cabReg.length / 2, y: cabReg.height / 2, z: halfW });
                cabCol.setTranslationWrtParent({ x: cabReg.x, y: cabReg.y, z: cabReg.z - trim / 2 });
            }
            return;
        }
        if (scenario.kind === "rear-truck") {
            const rearStart = vehicleSpec.rearCrushStart ?? -1.0;
            const halfLen = vehicleSpec.length / 2;
            const span = Math.max(0.45, rearStart + halfLen);
            const compressed = (x) =>
                x + depth * Math.min(1, Math.max(0, (rearStart - x) / span));
            for (const region of crushRegions) {
                if (region.id !== "rear" && region.id !== "rear-zone") continue;
                const collider = colliders.current.get(region.id);
                if (!collider) continue;
                const front = region.x + region.length / 2;
                const back = front - region.length;
                const cBack = compressed(back);
                const cFront = compressed(front);
                const half = Math.max(0.02, (cFront - cBack) / 2);
                collider.setHalfExtents({ x: half, y: region.height / 2, z: region.width / 2 });
                collider.setTranslationWrtParent({ x: cBack + half, y: region.y, z: region.z });
            }
            return;
        }
        for (const region of crushRegions) {
            const collider = colliders.current.get(region.id);
            if (!collider) continue;
            const front = region.x + region.length / 2;
            const back = front - region.length;
            const frontStart = vehicleSpec.frontCrushStart ?? 0.92;
            const halfLen = vehicleSpec.length / 2;
            const compressed = (x) =>
                x -
                depth *
                    Math.min(
                        1,
                        Math.max(0, (x - frontStart) / (halfLen - frontStart)),
                    );
            const half = Math.max(
                0.02,
                (compressed(front) - compressed(back)) / 2,
            );
            collider.setHalfExtents({
                x: half,
                y: region.height / 2,
                z: region.width / 2,
            });
            collider.setTranslationWrtParent({
                x: compressed(back) + half,
                y: region.y,
                z: region.z,
            });
        }
    }

    useEffect(() => {
        crush.current = { center: 0, left: 0, right: 0, side: 0, rear: 0 };
        wheelStates.current = [0, 1, 2, 3].map(() => ({
            compression: 0,
            grounded: true,
            spinAngle: 0,
        }));
        hoodPop.current = 0;
        batteryImpact.current = computeBatteryImpact({ scenarioId });
        onReady();
    }, []);

    useFrame(() => {
        const st = crushState.current;
        if (scenario.kind === "side-truck") {
            crush.current = {
                center: 0,
                left: 0,
                right: 0,
                side: st.depth,
                sideWidth: 1.15,
                rear: 0,
            };
        } else if (scenario.kind === "rear-truck") {
            crush.current = {
                center: 0,
                left: 0,
                right: 0,
                side: 0,
                rear: st.depth,
            };
        } else {
            const d = st.depth / maxCrush;
            const ratios = st.crushRatios;
            crush.current = {
                center: d * ratios.center,
                left: d * ratios.left,
                right: d * ratios.right,
                side: 0,
                rear: 0,
            };
        }
    }, -2.5);

    useBeforePhysicsStep(() => {
        const rigid = body.current;
        if (!rigid) return;

        if (phase === "Running" && !launched.current) {
            launched.current = true;
            rigid.setAngularDamping(0.15);
            if (scenario.hasTruck && truckBody.current) {
                truckBody.current.setAngularDamping(0.15);
                truckBody.current.setLinvel(
                    { x: launchSpeed / 3.6, y: 0, z: 0 },
                    true,
                );
            } else {
                rigid.setLinvel({ x: launchSpeed / 3.6, y: 0, z: 0 }, true);
            }
        }

        rigid.resetForces(true);
        rigid.resetTorques(true);
        const truck = scenario.hasTruck ? truckBody.current : null;
        if (truck) {
            truck.resetForces(true);
            truck.resetTorques(true);
            const tSusp = computeTruckSuspension({
                translation: truck.translation(),
                rotation: truck.rotation(),
                linvel: truck.linvel(),
                angvel: truck.angvel(),
                worldCom: truck.worldCom(),
                mass: truck.mass(),
                postImpact:
                    crushState.current.phase !== "approach" ||
                    impactRecorded.current,
                dt: physicsStep,
            });
            for (const tc of tSusp) {
                if (tc.force.y > 0)
                    truck.addForceAtPoint(tc.force, tc.forcePoint, true);
            }
        }

        const translation = rigid.translation();
        const rotation = rigid.rotation();
        const linvel = rigid.linvel();
        const angvel = rigid.angvel();
        const localCom = rigid.localCom();
        const worldCom = rigid.worldCom();
        const mass = rigid.mass();

        const st = crushState.current;
        const ratios = st.crushRatios;
        const isFrontal =
            scenario.kind === "frontal" || scenario.kind === "frontal-angled";
        const setbacks = isFrontal
            ? [
                  frontWheelSetback(st.depth * ratios.left),
                  frontWheelSetback(st.depth * ratios.right),
              ]
            : [0, 0];

        const susp = computeSuspensionForces({
            translation,
            rotation,
            linvel,
            angvel,
            localCom,
            worldCom,
            mass,
            vehicleSpec,
            setbacks,
            postImpact: st.phase !== "approach" || impactRecorded.current,
            allowLateralSlide: false,
            dt: physicsStep,
        });

        for (let i = 0; i < susp.length; i++) {
            const corner = susp[i];
            if (corner.grounded) {
                rigid.addForceAtPoint(corner.force, corner.forcePoint, true);
            }
            if (corner.id < 0) continue;
            const prevSpin = wheelStates.current[corner.id]?.spinAngle ?? 0;
            const wheelR = vehicleSpec.wheelMounts?.[corner.id]?.radius ?? vehicleSpec.tireRadius;
            const spinDelta = launched.current
                ? (corner.forwardSpeed * physicsStep) / wheelR
                : 0;
            wheelStates.current[corner.id] = {
                compression: corner.compression,
                grounded: corner.grounded,
                spinAngle: prevSpin + spinDelta,
            };
        }

        if (!launched.current) return;

        beforeVx.current = linvel.x;
        beforeVz.current = linvel.z;
        if (scenario.hasTruck) {
            if (!truck) return;
            const contact = sampleTruckCarContact(
                translation,
                rotation,
                truck.translation(),
                truck.rotation(),
                scenarioId,
                st.depth,
                vehicleSpec,
            );
            if (!contact.contactPoint) return;
      const vCar = rigid.velocityAtPoint(contact.contactPoint);
      const vTruck = truck.velocityAtPoint(contact.contactPoint);
      const vNormal = vTruck.x - vCar.x;
      const vTangent = vTruck.z - vCar.z;

      const restoreSolidColliders = () => {
        if (sensorsRestored.current) return;
        sensorsRestored.current = true;
        compressColliders(st.depth);
        for (const region of crushRegions) colliders.current.get(region.id)?.setSensor(false);
      };

      const nearLabWall = Math.abs(translation.x) > 42 || Math.abs(translation.z) > 15;
      if (nearLabWall) restoreSolidColliders();

      if (st.phase === 'separated') {
        const penetration = Math.max(0, -contact.minGap);
        if (contact.minGap < .02 && (vNormal > .03 || penetration > .002)) {
          // Keep truck from overlapping or passing through the struck car during braking or secondary contact.
          const mEffLin = 1 / (1 / mass + 1 / truck.mass());
          const sepVel = penetration > .002 ? Math.min(3.5, penetration / (physicsStep * 4)) : 0;
          const push = mEffLin * (Math.max(0, vNormal) + sepVel);
          const sepPoint = penetration > .01 ? worldCom : contact.contactPoint;
          const truckPoint = penetration > .01 ? truck.worldCom() : contact.contactPoint;
          rigid.applyImpulseAtPoint({ x: push, y: 0, z: 0 }, sepPoint, true);
          truck.applyImpulseAtPoint({ x: -push, y: 0, z: 0 }, truckPoint, true);
        } else if (contact.minGap > .05 && vNormal <= 0) {
          restoreSolidColliders();
        }
        return;
      }
            if (
                st.phase === "approach" &&
                (vNormal <= 0 || contact.minGap >= vNormal * physicsStep)
            )
                return;

            if (!sensorsActive.current) {
                sensorsActive.current = true;
                impactRecorded.current = true;
                impactSpeed.current = truck.linvel().x;
                onImpact(
                    scenario.kind === "side-truck"
                        ? "Right side doors"
                        : "Rear bumper",
                    { point: contact.contactPoint, speed: Math.abs(vNormal) },
                );
                for (const region of crushRegions)
                    colliders.current.get(region.id)?.setSensor(true);
            }

            const prevDepth = st.depth;
            const invCar = effectiveInvMassAlongAxis(
                worldCom,
                rotation,
                rigid.principalInertia(),
                mass,
                contact.contactPoint,
                { x: 1, y: 0, z: 0 },
            );
            const invTruck = effectiveInvMassAlongAxis(
                truck.worldCom(),
                truck.rotation(),
                truck.principalInertia(),
                truck.mass(),
                contact.contactPoint,
                { x: -1, y: 0, z: 0 },
            );
            const effectiveMass = 1 / (invCar + invTruck);

            const result = stepBarrierCrush(
                st,
                contact,
                vNormal,
                effectiveMass,
                physicsStep,
            );
            compressColliders(st.depth);

            const postGap = contact.minGap + (st.depth - prevDepth);
            if (postGap < -0.015 && (st.phase === "bottomed" || st.phase === "unloading")) {
                const mEffLin = 1 / (1 / mass + 1 / truck.mass());
                const guard = mEffLin * Math.min(2.5, (-postGap - 0.015) / (physicsStep * 4));
                rigid.applyImpulseAtPoint({ x: guard, y: 0, z: 0 }, worldCom, true);
                truck.applyImpulseAtPoint({ x: -guard, y: 0, z: 0 }, truck.worldCom(), true);
            }
            if (!result) return;

            const impulseMag = -result.preStepImpulse;
            const wallFrictionY = Math.max(
                -0.04 * Math.abs(impulseMag),
                Math.min(
                    0.04 * Math.abs(impulseMag),
                    -mass * 0.2 * (vCar.y - vTruck.y),
                ),
            );
            const tanFriction = Math.max(
                -0.28 * Math.abs(impulseMag),
                Math.min(0.28 * Math.abs(impulseMag), -mass * 0.35 * vTangent),
            );

            if (Math.abs(impulseMag) > 1e-6) {
                rigid.applyImpulseAtPoint(
                    { x: impulseMag, y: wallFrictionY, z: -tanFriction },
                    contact.contactPoint,
                    true,
                );
                truck.applyImpulseAtPoint(
                    { x: -impulseMag, y: -wallFrictionY, z: tanFriction },
                    contact.contactPoint,
                    true,
                );
            }
            if (Math.abs(result.postStepImpulse) > 1e-6) {
                const postMag = -result.postStepImpulse;
                pendingPostImpulse.current = {
                    impulse: { x: postMag, y: 0, z: 0 },
                    truckImpulse: { x: -postMag, y: 0, z: 0 },
                    point: contact.contactPoint,
                };
            }
            return;
        }

        const crushControlled = crushRegions.includes(leading);
        if (!crushControlled) return;

        const contact = sampleBarrierContact(
            translation,
            rotation,
            scenarioId,
            st.depth,
            vehicleSpec,
        );
        if (!contact.contactPoint) return;

        if (st.phase === "separated") {
            if (!sensorsRestored.current && contact.minGap > 0.04) {
                sensorsRestored.current = true;
                for (const region of crushRegions)
                    colliders.current.get(region.id)?.setSensor(false);
            }
            return;
        }

        const wn = contact.wallNormal;
        const wt = { x: -wn.z, y: 0, z: wn.x };
        const vAtContact = rigid.velocityAtPoint(contact.contactPoint);
        const vNormal = -(vAtContact.x * wn.x + vAtContact.z * wn.z);
        const vTangent = vAtContact.x * wt.x + vAtContact.z * wt.z;
        if (
            st.phase === "approach" &&
            (vNormal <= 0 || contact.minGap >= vNormal * physicsStep)
        )
            return;

        if (!sensorsActive.current) {
            sensorsActive.current = true;
            impactRecorded.current = true;
            impactSpeed.current = linvel.x;
            onImpact(leading.label, { point: contact.contactPoint, speed: Math.abs(vNormal) });
            for (const region of crushRegions)
                colliders.current.get(region.id)?.setSensor(true);
        }

        const inertia = rigid.principalInertia();
        const iyy = Math.max(400, inertia.y || 3100);
        const izz = Math.max(400, inertia.z || 2900);
        const ixx = Math.max(250, inertia.x || 650);
        const ry = contact.contactPoint.y - worldCom.y;
        const rz = contact.contactPoint.z - worldCom.z;
        const rx = contact.contactPoint.x - worldCom.x;
        const leverRoll = wn.x * ry;
        const leverYaw = wn.x * rz - wn.z * rx;
        const effectiveMass =
            1 /
            (1 / mass +
                ((leverRoll * leverRoll) / Math.min(ixx, izz)) * (ixx / izz) +
                (leverYaw * leverYaw) / iyy);

        const result = stepBarrierCrush(
            st,
            contact,
            vNormal,
            effectiveMass,
            physicsStep,
        );
        if (!result) return;

        compressColliders(st.depth);

        const impulsePoint =
            result.isUnloading && scenario.id === "offset"
                ? {
                      x: contact.contactPoint.x,
                      y: contact.contactPoint.y,
                      z: worldCom.z + rz * 0.45,
                  }
                : contact.contactPoint;

        const impulseMag = -result.preStepImpulse;
        const wallFrictionY = Math.max(
            -0.22 * Math.abs(impulseMag),
            Math.min(0.22 * Math.abs(impulseMag), -mass * 0.5 * vAtContact.y),
        );
        const tanFriction = Math.max(
            -0.42 * Math.abs(impulseMag),
            Math.min(0.42 * Math.abs(impulseMag), -mass * 0.48 * vTangent),
        );

        const ix = impulseMag * wn.x + tanFriction * wt.x;
        const iz = impulseMag * wn.z + tanFriction * wt.z;
        if (
            Math.abs(ix) > 1e-6 ||
            Math.abs(wallFrictionY) > 1e-6 ||
            Math.abs(iz) > 1e-6
        ) {
            rigid.applyImpulseAtPoint(
                { x: ix, y: wallFrictionY, z: iz },
                impulsePoint,
                true,
            );
        }

        if (Math.abs(result.postStepImpulse) > 1e-6) {
            const postMag = -result.postStepImpulse;
            pendingPostImpulse.current = {
                impulse: { x: postMag * wn.x, y: 0, z: postMag * wn.z },
                point: impulsePoint,
            };
        }
    });

    useAfterPhysicsStep((world) => {
        const rigid = body.current;
        if (!launched.current || !rigid) return;

        if (pendingPostImpulse.current) {
            rigid.applyImpulseAtPoint(
                pendingPostImpulse.current.impulse,
                pendingPostImpulse.current.point,
                true,
            );
            if (
                pendingPostImpulse.current.truckImpulse &&
                scenario.hasTruck &&
                truckBody.current
            ) {
                truckBody.current.applyImpulseAtPoint(
                    pendingPostImpulse.current.truckImpulse,
                    pendingPostImpulse.current.point,
                    true,
                );
            }
            pendingPostImpulse.current = null;
        }

        const linvel = rigid.linvel();
        const q = rigid.rotation();
        const fx = 1 - 2 * (q.y * q.y + q.z * q.z);
        const fy = 2 * (q.x * q.y + q.w * q.z);
        const fz = 2 * (q.x * q.z - q.w * q.y);
        const pitchDeg =
            (Math.asin(Math.max(-1, Math.min(1, -fy))) * 180) / Math.PI;
        const rawYawDeg = (Math.atan2(fz, fx) * 180) / Math.PI;
        const spawnYawDeg = (scenario.spawnYaw * 180) / Math.PI;
        let relYaw = (rawYawDeg + spawnYawDeg) % 360;
        if (relYaw > 180) relYaw -= 360;
        if (relYaw < -180) relYaw += 360;

        peakPitchDeg.current = Math.max(
            peakPitchDeg.current,
            Math.abs(pitchDeg),
        );
        peakYawDeg.current = Math.max(peakYawDeg.current, Math.abs(relYaw));

        const afterVx = linvel.x;
        const drop = scenario.hasTruck
            ? Math.abs(afterVx - beforeVx.current)
            : beforeVx.current - afterVx;
        const st = crushState.current;

        audio.crush(st.peakDepth);
        const frontalDepth =
            scenario.kind === "frontal" || scenario.kind === "frontal-angled"
                ? st.peakDepth
                : 0;
        const targetPop =
            frontalDepth > 0.14
                ? Math.min(0.022, (frontalDepth - 0.14) * 0.035)
                : 0;
        const hm = hoodMotion.current;
        const decelKick =
            drop > 0 && frontalDepth > 0.14
                ? Math.min(0.6, (drop / world.timestep) * 0.0004)
                : 0;
        hm.vel +=
            (targetPop - hm.angle) * 260 * world.timestep -
            hm.vel * 14 * world.timestep +
            decelKick * world.timestep;
        hm.angle = Math.max(0, hm.angle + hm.vel * world.timestep);
        hoodPop.current = hm.angle;

        if (impactRecorded.current || drop > 1e-5) {
            impactSpeed.current ??= beforeVx.current;
            minVxAfterImpact.current = Math.min(
                minVxAfterImpact.current,
                afterVx,
            );
            if (drop > 1e-5) {
                peakDeceleration.current = Math.max(
                    peakDeceleration.current,
                    drop / world.timestep,
                );
            }
            const bat = computeBatteryImpact({
                crushDepth: frontalDepth,
                sideDepth: scenario.kind === "side-truck" ? st.peakDepth : 0,
                rearDepth: scenario.kind === "rear-truck" ? st.peakDepth : 0,
                crushRatios: st.crushRatios,
                peakDecel: peakDeceleration.current,
                directHit: batteryDirectHit.current,
                scenarioId,
            });
            batteryImpact.current = bat;
            const impulse = scenario.hasTruck
                ? rigid.mass() *
                  Math.max(
                      Math.abs(afterVx),
                      Math.abs(
                          minVxAfterImpact.current === Infinity
                              ? 0
                              : minVxAfterImpact.current,
                      ),
                  )
                : rigid.mass() *
                  (impactSpeed.current -
                      Math.min(afterVx, minVxAfterImpact.current));
            onTelemetry({
                speed: impactSpeed.current * 3.6,
                impulse,
                deceleration: peakDeceleration.current,
                crushDepth: st.peakDepth,
                reboundSpeed: st.reboundSpeed * 3.6,
                peakPitch: peakPitchDeg.current,
                peakYaw: peakYawDeg.current,
                batteryStatus: bat.statusLabel,
            });
        }
    });

    return (
        <RigidBody
            ref={body}
            position={[launch.carX, 0, 0]}
            rotation={[0, scenario.spawnYaw, 0]}
            colliders={false}
            linearDamping={0}
            angularDamping={0}
            ccd
        >
            {regions.map((r) => (
                <CuboidCollider
                    key={r.id}
                    ref={(value) => {
                        if (value) colliders.current.set(r.id, value);
                    }}
                    name={r.label}
                    args={[r.length / 2, r.height / 2, r.width / 2]}
                    position={[r.x, r.y, r.z]}
                    mass={r.mass}
                    friction={0.45}
                    restitution={0.05}
                    onCollisionEnter={(event) => recordContact(r, event)}
                />
            ))}
            {editing && (
                <mesh
                    position={[editing.x, editing.y, editing.z]}
                    renderOrder={20}
                >
                    <boxGeometry
                        args={[editing.length, editing.height, editing.width]}
                    />
                    <meshBasicMaterial
                        color="#ffa43a"
                        wireframe
                        depthTest={false}
                        depthWrite={false}
                    />
                </mesh>
            )}
            <group
                name="Vehicle exterior"
                ref={vehicleVisual}
                onClick={(event) => pick(event, false)}
                onDoubleClick={(event) => pick(event, true)}
            >
                <CrashVehicle
                    spec={vehicleSpec}
                    crush={crush}
                    vehicleVisual={vehicleVisual}
                    xray={xray}
                    driverView={view === "Driver"}
                    wheelStates={wheelStates}
                    hoodPop={hoodPop}
                />
                {(xray || view === "Underbody") && (
                    <BatteryPack
                        region={regions.find((r) => r.id === "battery")}
                        vehicleSpec={vehicleSpec}
                        xray={xray}
                        selected={selected}
                        batteryImpact={batteryImpact}
                    />
                )}
            </group>
        </RigidBody>
    );
}

function Lab(props) {
    const {
        scenarioId,
        pick,
        view,
        crush,
        vehicleVisual,
        wheelStates,
        truckBody,
    } = props;
    const scenario = crashScenarios[scenarioId] || crashScenarios.full;
    return (
        <>
            <RigidBody type="fixed" name="floor" colliders={false}>
                <CuboidCollider
                    args={[48, 0.1, 18]}
                    position={[0, -0.1, 0]}
                    friction={0.85}
                    restitution={0}
                />
            </RigidBody>
            <RigidBody type="fixed" name="wall" colliders={false} friction={0.6} restitution={0.15}>
                <CuboidCollider args={[48, 4.5, 0.11]} position={[0, 4.5, -18]} />
                <CuboidCollider args={[48, 4.5, 0.11]} position={[0, 4.5, 18]} />
                <CuboidCollider args={[0.11, 4.5, 18]} position={[-48, 4.5, 0]} />
                <CuboidCollider args={[0.11, 4.5, 18]} position={[48, 4.5, 0]} />
            </RigidBody>
            {!scenario.hasTruck && (
                <RigidBody
                    type="fixed"
                    name="barrier"
                    colliders={false}
                    position={[6, 1.05, 0]}
                    friction={0.5}
                    restitution={0.08}
                >
                    {scenarioId === "full" && (
                        <CuboidCollider args={[0.45, 1.05, 1.8]} />
                    )}
                    {scenarioId === "offset" && (
                        <CuboidCollider
                            args={[0.45, 1.05, 1.0]}
                            position={[0, 0, -1.18]}
                        />
                    )}
                    {scenarioId === "angled30" && (
                        <CuboidCollider
                            args={[0.45, 1.05, 1.8]}
                            position={[-0.0603, 0, 0.225]}
                            rotation={[0, -Math.PI / 6, 0]}
                        />
                    )}
                    {scenarioId === "pole" && (
                        <>
                            <CylinderCollider
                                args={[1.05, 0.15]}
                                position={[-0.3, 0, 0]}
                            />
                            <CuboidCollider
                                args={[0.28, 1.05, 0.8]}
                                position={[0.17, 0, 0]}
                            />
                        </>
                    )}
                    <group
                        userData={{ label: "Barrier" }}
                        onClick={(e) => pick(e, false)}
                        onDoubleClick={(e) => pick(e, true)}
                    >
                        <Barrier mode={scenarioId} />
                    </group>
                </RigidBody>
            )}
            {scenario.hasTruck && (
                <RigidBody
                    ref={truckBody}
                    name="truck"
                    position={[props.launch.truckX, 0, 0]}
                    colliders={false}
                    linearDamping={0}
                    angularDamping={0}
                    ccd
                >
                    <CuboidCollider
                        args={[3.22, 1.15, 1.28]}
                        position={[-0.45, 1.35, 0]}
                        mass={5500}
                        friction={0.45}
                        restitution={0.05}
                    />
                    <CuboidCollider
                        args={[0.45, 0.45, 1.25]}
                        position={[3.22, 0.55, 0]}
                        mass={1000}
                        friction={0.45}
                        restitution={0.05}
                    />
                    <CuboidCollider
                        args={[0.42, 0.28, 1.24]}
                        position={[3.19, 1.28, 0]}
                        mass={1}
                        friction={0.45}
                        restitution={0.05}
                    />
                    <group
                        onClick={(e) => pick(e, false)}
                        onDoubleClick={(e) => pick(e, true)}
                    >
                        <TruckMesh />
                    </group>
                </RigidBody>
            )}
            <Vehicle {...props} />
            {view !== "Underbody" && (
                <UnderbodyShade
                    crush={crush}
                    vehicleVisual={vehicleVisual}
                    wheelStates={wheelStates}
                />
            )}
        </>
    );
}

const telemetryTabs = [
    { id: "metrics", label: "Impact Telemetry" },
    { id: "zones", label: "Zone Deformation" },
    { id: "battery", label: "HV Battery Matrix" },
];

const speedPresets = [35, 64, 100, 120];

function App() {
    const [audio] = useState(() => new AudioEngine());
    const [phase, setPhase] = useState("Loading");
    const [trial, setTrial] = useState(0);
    const body = useRef(null);
    const truckBody = useRef(null);
    const vehicleVisual = useRef(null);
    const selection = useRef(null);
    const crush = useRef({ center: 0, left: 0, right: 0, side: 0, rear: 0 });
    const wheelStates = useRef(
        [0, 1, 2, 3].map(() => ({
            compression: 0,
            grounded: true,
            spinAngle: 0,
        })),
    );
    const hoodPop = useRef(0);
    const batteryImpact = useRef(computeBatteryImpact({}));
    const captureCameraPose = useRef(null);
    const runCameraPose = useRef(null);

    const [vehicleId, setVehicleId] = useState("octavia");
    const [selected, setSelected] = useState("");
    const [command, setCommand] = useState({ view: "Isometric" });
    const [launchSpeed, setLaunchSpeed] = useState(50);
    const [distance, setDistance] = useState(9.3);
    const [scenarioId, setScenarioId] = useState("full");
    const [telemetryTab, setTelemetryTab] = useState("metrics");
    const [telemetry, setTelemetry] = useState(null);
    const [contacts, setContacts] = useState([]);
    const [impactStamp, setImpactStamp] = useState(0);
    const [ultraGraphics, setUltraGraphics] = useState(true);
    const [graphicsLoading, setGraphicsLoading] = useState(false);
    const graphicsBusyRef = useRef(false);
    const impactFiredRef = useRef(false);
    const [inspectorOpen, setInspectorOpen] = useState(false);
    const [crashSnapshot, setCrashSnapshot] = useState(null);
    const [pendingAutoRun, setPendingAutoRun] = useState(false);
    const [aiAuditOpen, setAiAuditOpen] = useState(false);
    const [tutorialOpen, setTutorialOpen] = useState(false);
    const tutorialCheckedRef = useRef(false);
    const viewportRef = useRef(null);

    function impact(label, contact) {
        audio.impact(contact);
        setPhase("Impact recorded");
        setContacts((old) => (old.includes(label) ? old : [...old, label]));
        if (!impactFiredRef.current) {
            impactFiredRef.current = true;
            setImpactStamp((n) => n + 1);
        }
    }
    const [xray, setXray] = useState(false);
    const [xrayLoading, setXrayLoading] = useState(false);
    const xrayRef = useRef(false);
    const xrayBusyRef = useRef(false);
    xrayRef.current = xray;
    const [follow, setFollow] = useState(false);
    const view = command.view;
    function clearSelection() {
        selection.current = null;
        setSelected("");
    }
    function runAsyncStage(busyRef, setBusy, apply) {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                apply();
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        busyRef.current = false;
                        setBusy(false);
                    });
                });
            });
        });
    }
    function setXrayAsync(next) {
        if (next === xrayRef.current || xrayBusyRef.current) return;
        clearSelection();
        runAsyncStage(xrayBusyRef, setXrayLoading, () => setXray(next));
    }
    function toggleXray() {
        setXrayAsync(!xrayRef.current);
    }
    function toggleUltraGraphics() {
        runAsyncStage(graphicsBusyRef, setGraphicsLoading, () => setUltraGraphics((v) => !v));
    }
    function preset(name) {
        clearSelection();
        setCommand({ view: name });
    }
    function home() {
        setFollow(false);
        preset("Isometric");
    }
    function focus() {
        if (selection.current)
            setCommand((current) => ({
                ...current,
                object: selection.current,
            }));
    }
    function pick(event, inspect) {
        if (event.delta > 4) return;
        event.stopPropagation();
        let object = event.object;
        let label = "Body panel";
        for (let part = object; part; part = part.parent) {
            if (part.userData.label) {
                object = part;
                label = part.userData.label;
                break;
            }
            if (/^Wheel[0-3]$/.test(part.name)) {
                object = part;
                label = [
                    "Rear wheel",
                    "Front wheel",
                    "Rear wheel",
                    "Front wheel",
                ][Number(part.name.slice(-1))];
                break;
            }
        }
        selection.current = object;
        setSelected(label);
        if (inspect) focus();
    }
    useEffect(() => {
        function keydown(e) {
            if (
                e.ctrlKey ||
                e.metaKey ||
                e.altKey ||
                e.target.isContentEditable ||
                e.target.matches("input:not([type=checkbox]),textarea,select")
            )
                return;
            const key = e.key.toLowerCase();
            if (views[key]) preset(views[key]);
            else if (key === "7" && !e.repeat) toggleXray();
            else if (key === "f") focus();
            else if (key === "r") home();
        }
        window.addEventListener("keydown", keydown);
        return () => window.removeEventListener("keydown", keydown);
    }, []);
    function reset(nextScenarioId = scenarioId, nextVehicleId = vehicleId) {
        audio.reset();
        setInspectorOpen(false);
        setCrashSnapshot(null);
        setTelemetry(null);
        setContacts([]);
        impactFiredRef.current = false;
        setImpactStamp(0);
        crush.current = { center: 0, left: 0, right: 0, side: 0, rear: 0 };
        wheelStates.current = [0, 1, 2, 3].map(() => ({
            compression: 0,
            grounded: true,
            spinAngle: 0,
        }));
        hoodPop.current = 0;
        batteryImpact.current = computeBatteryImpact({
            scenarioId: nextScenarioId,
        });
        clearSelection();
        if (nextScenarioId === scenarioId && nextVehicleId === vehicleId && runCameraPose.current) {
            setCommand({
                view: runCameraPose.current.view,
                restore: runCameraPose.current,
                stamp: Date.now(),
            });
        } else if (nextScenarioId !== scenarioId || nextVehicleId !== vehicleId) {
            runCameraPose.current = null;
            preset(view);
        }
        setPhase("Loading");
        setTrial((value) => value + 1);
    }
    function runCrash() {
        const effectiveMass = scenario.hasTruck
            ? truckDimensions.mass * vehicleSpec.mass / (truckDimensions.mass + vehicleSpec.mass)
            : vehicleSpec.mass;
        audio.start(scenario.hasTruck ? "truck" : vehicleId, scenarioId, effectiveMass);
        runCameraPose.current = captureCameraPose.current?.() ?? null;
        if (typeof window !== "undefined" && window.innerWidth < 1120) {
            viewportRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
        setPhase("Running");
    }
    function openInspector() {
        audio.reset();
        setCrashSnapshot({
            vehicleId,
            crush: { ...crush.current },
            wheelStates: wheelStates.current.map((w) => ({
                ...w,
                compression: 0,
            })),
            hoodPop: hoodPop.current,
            batteryImpact: { ...batteryImpact.current },
            telemetry,
            scenarioId,
            launchSpeed,
        });
        setInspectorOpen(true);
    }
    function changeScenario(nextId) {
        setScenarioId(nextId);
        reset(nextId, vehicleId);
    }
    function changeVehicle(nextVehicleId) {
        if (nextVehicleId === vehicleId) return;
        setVehicleId(nextVehicleId);
        reset(scenarioId, nextVehicleId);
    }

    function applyDirectorPlan(plan) {
        if (!plan) return;
        const nextVehicleId = vehicles[plan.vehicleId] ? plan.vehicleId : vehicleId;
        const nextScenarioId = crashScenarios[plan.scenarioId] ? plan.scenarioId : scenarioId;

        const needsReset =
            nextVehicleId !== vehicleId ||
            nextScenarioId !== scenarioId ||
            phase !== "Ready";

        if (nextVehicleId !== vehicleId) setVehicleId(nextVehicleId);
        if (nextScenarioId !== scenarioId) setScenarioId(nextScenarioId);
        if (typeof plan.launchSpeed === "number") setLaunchSpeed(plan.launchSpeed);
        if (typeof plan.distance === "number") setDistance(plan.distance);
        if (plan.cameraView) preset(plan.cameraView);

        if (needsReset) {
            reset(nextScenarioId, nextVehicleId);
        }
        if (plan.autoRun) {
            setPendingAutoRun(true);
        }
    }

    useEffect(() => {
        if (phase === "Ready" && pendingAutoRun) {
            setPendingAutoRun(false);
            runCrash();
        }
    }, [phase, pendingAutoRun]);

    useEffect(() => {
        if (phase === "Ready" && !tutorialCheckedRef.current) {
            tutorialCheckedRef.current = true;
            if (!hasSeenTutorial()) {
                const id = setTimeout(() => setTutorialOpen(true), 250);
                return () => clearTimeout(id);
            }
        }
    }, [phase]);

    const hasTelemetry = contacts.length > 0 && telemetry;
    const vehicleSpec = vehicles[vehicleId] || vehicles.octavia;
    const regions = useMemo(() => buildVehicleRegions(vehicleSpec), [vehicleSpec]);
    const scenario = crashScenarios[scenarioId] || crashScenarios.full;
    const launch = useMemo(() => launchPositions(scenarioId, vehicleSpec, distance),
        [scenarioId, vehicleSpec, distance]);
    const cameraTabOptions = useMemo(
        () => Object.entries(views).map(([shortcut, label]) => ({ id: label, label, shortcut })),
        [],
    );
    const activeMass = scenario.hasTruck ? truckDimensions.mass : vehicleSpec.mass;
    const launchMs = (launchSpeed / 3.6).toFixed(1);
    const initialKeKj = ((0.5 * activeMass * (launchSpeed / 3.6) ** 2) / 1000).toFixed(1);

    const damageSummary = useMemo(
        () => summarizeCarDamage({ crush: crush.current, scenarioId, telemetry }),
        [telemetry, scenarioId],
    );
    const batteryModules = useMemo(
        () => computeBatteryModules(batteryImpact.current, vehicleSpec),
        [telemetry, scenarioId, vehicleId, trial],
    );
    const aiContext = useMemo(
        () =>
            buildCrashContext({
                vehicleId,
                scenarioId,
                launchSpeed,
                distance,
                telemetry,
                damageSummary,
                batteryImpact: batteryImpact.current,
                batteryModules,
                regions,
                selectedPart: selected,
            }),
        [vehicleId, scenarioId, launchSpeed, distance, telemetry, damageSummary, batteryModules, regions, selected],
    );
    const batInfo = batteryImpact.current;
    const batBadgeClass =
        batInfo.stressLevel >= 0.6
            ? "badge-critical"
            : batInfo.stressLevel >= 0.15
              ? "badge-elevated"
              : "badge-nominal";

    const maxScenarioDepth = scenario.maxDepth || maxCrush;
    const crushPct = hasTelemetry ? Math.min(100, (telemetry.crushDepth / maxScenarioDepth) * 100) : 0;
    const decelG = hasTelemetry ? telemetry.deceleration / 9.81 : 0;
    const decelPct = hasTelemetry ? Math.min(100, (decelG / 75) * 100) : 0;
    const speedPct = hasTelemetry ? Math.min(100, (telemetry.speed / 120) * 100) : 0;
    const impulsePct = hasTelemetry ? Math.min(100, (telemetry.impulse / 75000) * 100) : 0;

    const zoneRows = [
        { label: "Front center / hood", mm: damageSummary.frontCenterMm, cap: maxCrush * 1000 },
        { label: "Front left fender", mm: damageSummary.frontLeftMm, cap: maxCrush * 1000 },
        { label: "Front right fender", mm: damageSummary.frontRightMm, cap: maxCrush * 1000 },
        { label: "Right door & B-pillar", mm: damageSummary.sideMm, cap: maxSideCrush * 1000 },
        { label: "Rear trunk & quarter", mm: damageSummary.rearMm, cap: maxRearCrush * 1000 },
    ];

    function inspectModule(label) {
        setSelected(label);
        if (!xrayRef.current) setXrayAsync(true);
    }

    return (
        <main>
            <header className="app-header">
                <div className="brand-group">
                    <div className="brand">
                        <strong>
                            EVC Impact Lab
                        </strong>
                    </div>
                    <span className="header-vehicle">
                        {vehicleSpec.label}{scenario.hasTruck ? " vs Freightliner Cascadia" : ""}
                    </span>
                </div>

                <div className="header-telemetry">
                    <SoundControls audio={audio} vehicle={scenario.hasTruck ? "truck" : vehicleId}/>
                    <button
                        type="button"
                        className={`header-quality-btn header-audit-btn ${hasTelemetry ? "is-audit-ready" : ""}`}
                        onClick={() => setAiAuditOpen(true)}
                        title="Open AI Audit workspace"
                    >
                        <Sparkles size={14} aria-hidden="true"/>
                        <span>AI Audit</span>
                    </button>
                    <button
                        type="button"
                        className={`header-quality-btn ${ultraGraphics ? "is-ultra" : ""}`}
                        disabled={graphicsLoading}
                        onClick={toggleUltraGraphics}
                        title="Toggle Ultra post-processing, high DPI, and studio reflections"
                    >
                        <span>{ultraGraphics ? "Ultra" : "Balanced"}</span>
                    </button>
                    <button
                        type="button"
                        className="header-quality-btn"
                        onClick={() => setTutorialOpen(true)}
                        title="Replay quick feature tour"
                        aria-label="Open feature tutorial"
                    >
                        <HelpCircle size={14} aria-hidden="true"/>
                        <span>Tour</span>
                    </button>
                </div>
            </header>

            <section className="workspace">
                <div className="cockpit-stage">
                <div className="viewport" ref={viewportRef}>
                    <Canvas
                        shadows
                        frameloop={inspectorOpen ? "never" : "always"}
                        dpr={ultraGraphics ? [1, 2] : [1, 1.25]}
                        gl={{ antialias: true, powerPreference: "high-performance", toneMapping: ACESFilmicToneMapping, toneMappingExposure: 1.04 }}
                        camera={{ fov: 39 }}
                        fallback={<p>A WebGL-capable browser is required.</p>}
                    >
                    <CrashAudio audio={audio} body={body} truckBody={truckBody} hasTruck={scenario.hasTruck}/>
                    <InspectionCamera
                            launch={launch}
                            truckBody={truckBody}
                            vehicleVisual={vehicleVisual}
                            view={view}
                            command={command}
                            follow={follow}
                            poseCaptureRef={captureCameraPose}
                            spec={vehicleSpec}
                        />
                        <Suspense fallback={null}>
                            <HallLighting vehicleVisual={vehicleVisual} impactStamp={impactStamp} />
                            <CrashHall underbody={view === "Underbody"} impactStamp={impactStamp} />
                            {view !== "Underbody" && (
                                <>
                                    <RubberMarks spec={vehicleSpec} />
                                    <SkidTrails vehicleVisual={vehicleVisual} impactStamp={impactStamp} spec={vehicleSpec} />
                                </>
                            )}
                            <ImpactEffects
                                impactStamp={impactStamp}
                                scenarioId={scenarioId}
                                vehicleVisual={vehicleVisual}
                                speed={launchSpeed}
                            />
                            {ultraGraphics && <PostEffects />}
                            <Physics
                                updatePriority={-3}
                                key={trial + "-" + scenarioId + "-" + vehicleId}
                                gravity={[0, -9.81, 0]}
                                timeStep={physicsStep}
                            >
                                <Lab
                                    launch={launch}
                                    audio={audio}
                                    vehicleId={vehicleId}
                                    spec={vehicleSpec}
                                    launchSpeed={launchSpeed}
                                    scenarioId={scenarioId}
                                    onTelemetry={setTelemetry}
                                    xray={xray}
                                    regions={regions}
                                    editing={null}
                                    vehicleVisual={vehicleVisual}
                                    body={body}
                                    truckBody={truckBody}
                                    view={view}
                                    pick={pick}
                                    selected={selected}
                                    phase={phase}
                                    crush={crush}
                                    wheelStates={wheelStates}
                                    hoodPop={hoodPop}
                                    batteryImpact={batteryImpact}
                                    onReady={() => setPhase("Ready")}
                                    onImpact={impact}
                                />
                            </Physics>
                        </Suspense>
                    </Canvas>
                    {(phase === "Loading" || xrayLoading || graphicsLoading) && (
                        <LabLoader
                            vehicle={vehicleSpec}
                            caption={
                                xrayLoading
                                    ? (xray ? "Closing X-ray mode" : "Switching to X-ray view")
                                    : graphicsLoading
                                      ? `Applying ${ultraGraphics ? "Balanced" : "Ultra"} graphics`
                                      : undefined
                            }
                        />
                    )}

                    <div className="hud-top">
                        <div className="hud-top-left">
                            <div className="status-pill hud-glass" role="status">
                                <span className="status-dot" data-phase={phase}/>
                                <TextSwap text={phase}/>
                            </div>
                            {contacts.length > 0 && (
                                <span className="contact-chip hud-glass">
                                    Contact: {contacts.join(", ")}
                                </span>
                            )}
                        </div>
                    </div>

                    <div className="hud-bottom">
                        <div className="hud-cluster">
                            <SlidingTabs
                                className="t-tabs-hud"
                                options={cameraTabOptions}
                                value={view}
                                onChange={preset}
                                ariaLabel="Camera views"
                            />
                            <MotionToggle
                                checked={follow}
                                onChange={setFollow}
                                label="Follow"
                                className="hud-switch-row hud-glass"
                            />
                            <button type="button" className="hud-btn hud-glass" onClick={home}>
                                <Camera size={14} aria-hidden="true"/>
                                <span>Reset view</span>
                            </button>
                        </div>

                        <div className="hud-cluster">
                            {(selected || xray || view === "Underbody") && (
                                <span className="selection-chip hud-glass">
                                    {[xray || view === "Underbody" ? "Battery X-ray" : "", selected].filter(Boolean).join(" / ")}
                                </span>
                            )}
                            <MotionToggle
                                checked={xray}
                                onChange={toggleXray}
                                loading={xrayLoading}
                                label="X-ray (7)"
                                className="hud-switch-row hud-glass"
                            />
                        </div>
                    </div>
                </div>

                <div className="cockpit-rail">
                <div className="command-bay">
                    <div className="dock-block">
                        <div className="bay-section">
                            <div className="bay-head">
                                <h2 className="bay-title">Vehicle</h2>
                            </div>
                            <div className="vehicle-grid" role="radiogroup" aria-label="Test vehicle">
                                {Object.values(vehicles).map((v) => {
                                    const active = vehicleId === v.id;
                                    const chipLabel = v.shortLabel.replace("Mercedes ", "").replace("Tesla ", "");
                                    return (
                                        <button
                                            key={v.id}
                                            type="button"
                                            role="radio"
                                            aria-checked={active}
                                            title={v.label}
                                            disabled={phase !== "Ready" && !active}
                                            className={`scenario-btn ${active ? "is-active" : ""}`}
                                            onClick={() => phase === "Ready" && !active && changeVehicle(v.id)}
                                        >
                                            <span>{chipLabel}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="bay-section">
                            <div className="bay-head">
                                <h2 className="bay-title">Scenario</h2>
                            </div>
                            <div className="scenario-grid" role="radiogroup" aria-label="Crash scenario">
                                {Object.values(crashScenarios).map((s) => {
                                    const active = scenarioId === s.id;
                                    return (
                                        <button
                                            key={s.id}
                                            type="button"
                                            role="radio"
                                            aria-checked={active}
                                            disabled={phase !== "Ready" && !active}
                                            className={`scenario-btn ${active ? "is-active" : ""}`}
                                            onClick={() => phase === "Ready" && !active && changeScenario(s.id)}
                                        >
                                            <span>{s.label}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>

                    <div className="launch-bay">
                        <div className="bay-head">
                            <h2 className="bay-title">Speed</h2>
                            <span className="bay-sub">{launchSpeed} km/h</span>
                        </div>

                        <div className="speed-controls">
                            <input
                                aria-label="Launch speed (km/h)"
                                className="deck-range"
                                type="range"
                                min="10"
                                max="120"
                                step="1"
                                value={launchSpeed}
                                disabled={phase !== "Ready"}
                                onChange={(event) => setLaunchSpeed(Number(event.target.value))}
                            />
                            <div className="speed-presets">
                                {speedPresets.map((spd) => (
                                    <button
                                        key={spd}
                                        type="button"
                                        disabled={phase !== "Ready"}
                                        className={`preset-chip ${launchSpeed === spd ? "is-active" : ""}`}
                                        onClick={() => setLaunchSpeed(spd)}
                                    >
                                        {spd}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <label className="distance-control">
                            <span className="bay-title">Distance</span>
                            <input className="deck-range" type="range" aria-label="Starting distance (m)"
                                min="1" max="20" step="0.1" value={distance}
                                disabled={phase !== "Ready"}
                                onChange={(event) => {
                                    setDistance(Number(event.target.value));
                                    runCameraPose.current = null;
                                    preset(view);
                                }}/>
                            <output>{distance.toFixed(1)} m</output>
                        </label>
                        <div className="deck-actions">
                            <button
                                type="button"
                                className="btn btn-primary deck-run-cta"
                                disabled={phase !== "Ready"}
                                onClick={runCrash}
                            >
                                <Play size={15} fill="currentColor" aria-hidden="true"/>
                                <span>Run Crash</span>
                            </button>
                            <button
                                type="button"
                                className="btn"
                                disabled={phase === "Loading"}
                                onClick={() => reset()}
                            >
                                <RotateCcw size={14} aria-hidden="true"/>
                                <span>Reset</span>
                            </button>
                            <button
                                type="button"
                                className={`btn btn-secondary ${hasTelemetry ? "is-ready" : ""}`}
                                disabled={!hasTelemetry}
                                onClick={openInspector}
                            >
                                <Box size={14} aria-hidden="true"/>
                                <span>3D Studio</span>
                            </button>
                            <button
                                type="button"
                                className={`btn ai-launch-btn ${hasTelemetry ? "is-ready" : ""}`}
                                onClick={() => setAiAuditOpen(true)}
                            >
                                <Sparkles size={14} aria-hidden="true"/>
                                <span>AI Audit</span>
                            </button>
                        </div>
                    </div>
                </div>

                <div className="rail-summary">
                    <div className="bay-head">
                        <h2 className="bay-title">Live Readout</h2>
                        <span className={`pack-badge ${batBadgeClass}`}>{batInfo.statusLabel}</span>
                    </div>
                    <dl className="rail-summary-grid">
                        <div>
                            <dt>Peak crush</dt>
                            <dd>{hasTelemetry ? `${Math.round(telemetry.crushDepth * 1000)} mm` : "--"}</dd>
                        </div>
                        <div>
                            <dt>Peak decel</dt>
                            <dd>{hasTelemetry ? `${decelG.toFixed(1)} g` : "--"}</dd>
                        </div>
                        <div>
                            <dt>Rebound</dt>
                            <dd>{hasTelemetry ? `${telemetry.reboundSpeed.toFixed(1)} km/h` : "--"}</dd>
                        </div>
                        <div>
                            <dt>Impact speed</dt>
                            <dd>{hasTelemetry ? `${telemetry.speed.toFixed(1)} km/h` : "--"}</dd>
                        </div>
                        <div>
                            <dt>Cell intrusion</dt>
                            <dd>{hasTelemetry ? `${Math.max(0, ...batteryModules.map((m) => m.intrusionMm))} mm` : "--"}</dd>
                        </div>
                        <div>
                            <dt>Kinetic energy</dt>
                            <dd>{`${initialKeKj} kJ`}</dd>
                        </div>
                    </dl>
                    <div className="rail-pack-section">
                        <div className="rail-pack-head">
                            <span>HV Battery Modules</span>
                            <span>{xray ? "X-ray focus active" : "Click cell for X-ray"}</span>
                        </div>
                        <div className="rail-pack-grid">
                            {batteryModules.map((m) => (
                                <button
                                    key={m.label}
                                    type="button"
                                    className={`rail-pack-cell mod-${m.status.toLowerCase()} ${selected === m.label ? "is-selected" : ""}`}
                                    onClick={() => inspectModule(m.label)}
                                    title={`${m.label}: ${Math.round(m.stress * 100)}% load, ${m.intrusionMm} mm intrusion`}
                                >
                                    <strong>{m.label.replace("Module ", "")}</strong>
                                    <span>{Math.round(m.stress * 100)}%</span>
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
                </div>
                </div>

                <div className="telemetry-panel">
                    <div className="telemetry-panel-head">
                        <SlidingTabs
                            options={telemetryTabs}
                            value={telemetryTab}
                            onChange={setTelemetryTab}
                            ariaLabel="Telemetry sections"
                        />
                        <span className={`pack-badge ${batBadgeClass}`}>
                            Battery: {batInfo.statusLabel}
                        </span>
                    </div>

                    {telemetryTab === "metrics" && (
                        <>
                            <dl className="telemetry-kpis">
                                <div className="kpi-card">
                                    <dt>Peak crush depth</dt>
                                    <dd><DigitPop value={hasTelemetry ? `${telemetry.crushDepth.toFixed(2)} m` : "--"}/></dd>
                                    <span className="kpi-sub">{hasTelemetry ? `${Math.round(telemetry.crushDepth * 1000)} mm` : "Awaiting run"}</span>
                                </div>
                                <div className="kpi-card">
                                    <dt>Peak deceleration</dt>
                                    <dd><DigitPop value={hasTelemetry ? `${telemetry.deceleration.toFixed(1)} m/s²` : "--"}/></dd>
                                    <span className="kpi-sub">{hasTelemetry ? `${decelG.toFixed(1)} g peak load` : "Awaiting run"}</span>
                                </div>
                                <div className="kpi-card">
                                    <dt>Impact speed</dt>
                                    <dd><DigitPop value={hasTelemetry ? `${telemetry.speed.toFixed(1)} km/h` : "--"}/></dd>
                                    <span className="kpi-sub">{hasTelemetry ? `${launchMs} m/s launch` : "Contact velocity"}</span>
                                </div>
                                <div className="kpi-card">
                                    <dt>Collision impulse</dt>
                                    <dd><DigitPop value={hasTelemetry ? `${Math.round(telemetry.impulse).toLocaleString()} N·s` : "--"}/></dd>
                                    <span className="kpi-sub">{initialKeKj} kJ kinetic energy</span>
                                </div>
                            </dl>
                            <dl className="kinematics-strip">
                                <div className="kin-cell">
                                    <dt>Rebound speed</dt>
                                    <dd><DigitPop value={hasTelemetry ? `${telemetry.reboundSpeed.toFixed(1)} km/h` : "--"}/></dd>
                                </div>
                                <div className="kin-cell">
                                    <dt>Peak nose pitch</dt>
                                    <dd><DigitPop value={hasTelemetry ? `${telemetry.peakPitch.toFixed(1)}°` : "--"}/></dd>
                                </div>
                                <div className="kin-cell">
                                    <dt>Peak yaw spin</dt>
                                    <dd><DigitPop value={hasTelemetry ? `${telemetry.peakYaw.toFixed(1)}°` : "--"}/></dd>
                                </div>
                                <div className="kin-cell">
                                    <dt>Cabin glass</dt>
                                    <dd>{damageSummary.glassStatus}</dd>
                                </div>
                            </dl>
                        </>
                    )}

                    {telemetryTab === "zones" && (
                        <>
                            <div className="zone-bars">
                                {zoneRows.map((z) => {
                                    const pct = Math.min(100, (z.mm / z.cap) * 100);
                                    const tone = pct >= 60 ? "is-crit" : pct >= 22 ? "is-warn" : "is-nominal";
                                    return (
                                        <div key={z.label} className="zone-row">
                                            <div className="zone-row-head">
                                                <span>{z.label}</span>
                                                <strong>{z.mm} mm</strong>
                                            </div>
                                            <div className="meter-track">
                                                <div className={`meter-fill ${tone}`} style={{ width: `${pct}%` }}/>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                            <div className="zone-meta">
                                <span>Front wheel setback: {damageSummary.frontSetbackMm} mm</span>
                                <span>Rear wheel setback: {damageSummary.rearSetbackMm} mm</span>
                                <span>Cabin glass: {damageSummary.glassStatus}</span>
                            </div>
                        </>
                    )}

                    {telemetryTab === "battery" && (
                        <div className="battery-tab-body">
                            <div>
                                <div className="module-grid-head">
                                    <span>Rear (A1-C1)</span>
                                    <span>Front (A4-C4)</span>
                                </div>
                                <div className="module-grid">
                                    {batteryModules.map((m) => (
                                        <button
                                            key={m.label}
                                            type="button"
                                            className={`mod-cell mod-${m.status.toLowerCase()} ${selected === m.label ? "is-selected" : ""}`}
                                            onClick={() => inspectModule(m.label)}
                                            title={`Highlight ${m.label} in X-ray view`}
                                        >
                                            <strong>{m.label.replace("Module ", "")}</strong>
                                            <span>{Math.round(m.stress * 100)}%</span>
                                            <small>{m.intrusionMm} mm</small>
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="battery-summary-col">
                                <div className="zone-row-head">
                                    <span>Pack state</span>
                                    <strong>{batInfo.statusLabel}</strong>
                                </div>
                                <div className="zone-row-head">
                                    <span>Max cell intrusion</span>
                                    <strong>{Math.max(...batteryModules.map((m) => m.intrusionMm))} mm</strong>
                                </div>
                                <div className="zone-row-head">
                                    <span>Click any cell</span>
                                    <strong>Focuses 3D X-ray</strong>
                                </div>
                                <button
                                    type="button"
                                    className={`btn btn-secondary ${hasTelemetry ? "is-ready" : ""}`}
                                    disabled={!hasTelemetry}
                                    onClick={openInspector}
                                >
                                    <Box size={15} aria-hidden="true"/>
                                    <span>Open 3D Studio</span>
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </section>
            {inspectorOpen && crashSnapshot && (
                <PostCrashInspector
                    snapshot={crashSnapshot}
                    ultraGraphics={ultraGraphics}
                    onClose={() => setInspectorOpen(false)}
                />
            )}
            <CrashAssistant
                open={aiAuditOpen}
                onClose={() => setAiAuditOpen(false)}
                context={aiContext}
                onApplyPlan={applyDirectorPlan}
                onSelectModule={inspectModule}
            />
            <TutorialTour
                open={tutorialOpen}
                onClose={() => setTutorialOpen(false)}
            />
        </main>
    );
}
createRoot(document.getElementById("root")).render(<App />);
