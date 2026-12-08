---
title: nimbus — nó blockchain compatível com EVM
org: Projeto pessoal
company: Personal
category: open-source
year: 2026
period: 2026
order: 4
featured: true
caseStudy: true
role: Autor
status: Open source
stack: Rust · revm · axum
tech: [Rust, revm, sled, axum, Docker]
summary: Um nó compatível com Ethereum em Rust que executa bytecode EVM real via revm, persiste estado com sled e expõe mais de 14 métodos JSON-RPC eth_*.
links:
  repo: https://github.com/natanmacielc/nimbus-evm-compatible-node
metrics:
  - { value: "14+", label: "métodos JSON-RPC eth_*" }
  - { value: "revm", label: "execução real de bytecode EVM" }
  - { value: "CI", label: "gates de clippy + fmt" }
---

## O problema

Entender a execução de uma blockchain por dentro, e não por meio de um SDK: como o estado é armazenado, como as transações são executadas e o que a interface RPC de um nó precisa garantir.

## O sistema

1. Execução via revm, para que o nó rode bytecode EVM real.
2. Estado persistido em disco com sled, que sobrevive a reinícios.
3. Uma API JSON-RPC 2.0 sobre axum com mais de 14 métodos eth_*.
4. Uma suíte de testes em várias camadas — ida e volta RPC, persistência após reinício, mempool e caminhos de falha — com gates de CI de clippy e fmt, além de documentação de arquitetura e segurança.

## Resultado

Um nó funcional e testado com o qual ferramentas padrão de Ethereum conseguem conversar, e uma referência de como clientes de execução são montados.
