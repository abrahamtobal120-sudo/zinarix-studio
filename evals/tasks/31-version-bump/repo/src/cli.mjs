#!/usr/bin/env node
import { VERSION } from './version.mjs';

if (process.argv.includes('--version')) console.log(VERSION);
