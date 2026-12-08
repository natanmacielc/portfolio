#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import { defineApp } from '../lib/app.ts';

defineApp(new App(), process.env.CDK_DEFAULT_ACCOUNT);
