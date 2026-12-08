---
title: ATM hardware orchestration & multi-cloud rollout
org: F1RST Digital Services (Santander Group)
company: Santander
category: client
year: 2023
period: Sep 2023 — Aug 2025
order: 2
featured: true
caseStudy: true
role: Senior Software Engineer
status: 18,000 terminals in the field
stack: Java 17 · Angular · OpenShift
tech: [Java, Spring Boot, Angular, WebSockets, Kafka, RabbitMQ, IBM MQ, OpenShift, AWS, Azure, GCP, Elastic Stack, Grafana]
summary: Built the Java layer that orchestrates ATM peripherals across 18,000 terminals and a hybrid multi-cloud rollout that cut fleet deploys from months to minutes.
metrics:
  - { value: "18,000", label: "ATM terminals" }
  - { value: "2M", label: "daily customer transactions" }
  - { value: "months → minutes", label: "fleet-wide rollout time" }
  - { value: "3", label: "clouds: AWS, Azure, GCP" }
---

## The problem

A self-service network of 18,000 ATMs had to coordinate physical devices — cash dispensers, card readers, PIN pads, receipt printers — with modern web front ends, and every release took months to reach the whole fleet.

## The system

1. A Java hardware-orchestration layer that drives each peripheral through the transaction lifecycle and reports device state as events.
2. WebSocket channels between Angular 14+ front ends and the hardware layer, keeping UI state synchronized with physical device state during monetary transactions.
3. Hybrid multi-cloud deployment on OpenShift spanning AWS, Azure, and GCP, with messaging over Kafka, RabbitMQ, and IBM MQ.
4. Observability with Logstash, Elasticsearch, Kibana, and Grafana dashboards across critical transaction services.

## Outcome

2M customer transactions a day flow through the orchestration layer, and fleet-wide rollouts that used to take months now take minutes.
