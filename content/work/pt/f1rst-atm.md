---
title: Orquestração de hardware de caixas eletrônicos e rollout multicloud
org: F1RST Digital Services (Grupo Santander)
company: Santander
category: client
year: 2023
period: Set 2023 — Ago 2025
order: 2
featured: true
caseStudy: true
role: Engenheiro de Software Sênior
status: 18.000 terminais em campo
stack: Java 17 · Angular · OpenShift
tech: [Java, Spring Boot, Angular, WebSockets, Kafka, RabbitMQ, IBM MQ, OpenShift, AWS, Azure, GCP, Elastic Stack, Grafana]
summary: Camada Java que orquestra periféricos de caixas eletrônicos em 18.000 terminais e um rollout multicloud híbrido que reduziu deploys da frota de meses para minutos.
metrics:
  - { value: "18.000", label: "terminais de autoatendimento" }
  - { value: "2M", label: "transações diárias de clientes" }
  - { value: "meses → minutos", label: "tempo de rollout da frota" }
  - { value: "3", label: "nuvens: AWS, Azure, GCP" }
---

## O problema

Uma rede de 18.000 caixas eletrônicos precisava coordenar dispositivos físicos — dispensadores de cédulas, leitores de cartão, PIN pads, impressoras de recibo — com front ends web modernos, e cada release levava meses para chegar a toda a frota.

## O sistema

1. Uma camada Java de orquestração de hardware que conduz cada periférico pelo ciclo de vida da transação e publica o estado dos dispositivos como eventos.
2. Canais WebSocket entre front ends Angular 14+ e a camada de hardware, mantendo o estado da interface sincronizado com o estado físico durante transações monetárias.
3. Deploy multicloud híbrido em OpenShift abrangendo AWS, Azure e GCP, com mensageria em Kafka, RabbitMQ e IBM MQ.
4. Observabilidade com Logstash, Elasticsearch, Kibana e dashboards no Grafana em serviços transacionais críticos.

## Resultado

2M de transações de clientes por dia passam pela camada de orquestração, e rollouts que levavam meses agora levam minutos.
