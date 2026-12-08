---
title: 3D portfolio world
org: Personal project
company: Personal
category: personal
year: 2026
period: 2026
order: 5
featured: false
caseStudy: true
role: Author
status: Open source
stack: Three.js · WebGPU · GLSL
tech: [Three.js, WebGPU, TypeScript, GLSL]
summary: An interactive 3D world with a custom character model, an animation state machine, and a rendering pipeline refactored around SOLID principles.
links:
  repo: https://github.com/natanmacielc/portfolio-2026
metrics:
  - { value: "WebGPU", label: "renderer" }
  - { value: "FSM", label: "character animation state machine" }
  - { value: "SOLID", label: "rendering pipeline design" }
---

## The problem

Build an explorable 3D world in the browser without the code turning into one giant render loop.

## The system

1. A custom character model driven by an animation state machine (idle, walk, run, interact).
2. A Three.js rendering pipeline on WebGPU with custom GLSL, refactored around SOLID principles so passes and systems can be swapped independently.

## Outcome

An interactive world that runs in the browser, and the shader experience reused in this site's hero and backgrounds.
