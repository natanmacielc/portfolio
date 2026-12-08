import { HostedZone, type IHostedZone } from 'aws-cdk-lib/aws-route53';
import type { Construct } from 'constructs';

/** The existing hosted zone for the domain: by id when given (`-c hostedZoneId=…`, no AWS call), else looked up. */
export const zoneFor = (scope: Construct, domain: string, hostedZoneId?: string): IHostedZone =>
  hostedZoneId
    ? HostedZone.fromHostedZoneAttributes(scope, 'Zone', { hostedZoneId, zoneName: domain })
    : HostedZone.fromLookup(scope, 'Zone', { domainName: domain });
