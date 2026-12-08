---
title: nimbus — EVM-compatible blockchain node
org: Personal project
company: Personal
category: open-source
year: 2026
period: 2026
order: 4
featured: true
caseStudy: true
role: Author
status: Open source
stack: Rust · revm · axum
tech: [Rust, revm, sled, axum, Docker]
summary: An Ethereum-compatible node in Rust that executes real EVM bytecode via revm, persists state with sled, and serves 14+ eth_* JSON-RPC methods.
links:
  repo: https://github.com/natanmacielc/nimbus-evm-compatible-node
metrics:
  - { value: "14+", label: "eth_* JSON-RPC methods" }
  - { value: "revm", label: "real EVM bytecode execution" }
  - { value: "CI", label: "clippy + fmt gates" }
---

## The problem

Understand blockchain execution from the inside instead of through an SDK: how state is stored, how transactions execute, and what a node's RPC surface has to guarantee.

## The system

1. Execution through revm, so the node runs real EVM bytecode.
2. Disk-persistent state with sled that survives restarts.
3. A JSON-RPC 2.0 API built on axum covering 14+ eth_* methods.
4. A multi-layer test suite — RPC round-trip, restart persistence, mempool, and failure paths — under clippy and fmt CI gates, plus architecture and security docs.

## Outcome

A working, tested node that standard Ethereum tooling can talk to, and a reference for how execution clients are put together.
