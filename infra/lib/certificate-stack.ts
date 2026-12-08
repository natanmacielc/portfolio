import { Stack, type StackProps } from 'aws-cdk-lib';
import { Certificate, CertificateValidation, type ICertificate } from 'aws-cdk-lib/aws-certificatemanager';
import type { Construct } from 'constructs';
import { zoneFor } from './zone.ts';

/** The TLS certificate for the apex domain, in us-east-1 as CloudFront requires. ACM public certificates are free. */
export class CertificateStack extends Stack {
  readonly certificate: ICertificate;

  constructor(scope: Construct, id: string, props: StackProps & { domain: string; hostedZoneId?: string }) {
    super(scope, id, props);
    this.certificate = new Certificate(this, 'Certificate', {
      domainName: props.domain,
      validation: CertificateValidation.fromDns(zoneFor(this, props.domain, props.hostedZoneId)),
    });
  }
}
