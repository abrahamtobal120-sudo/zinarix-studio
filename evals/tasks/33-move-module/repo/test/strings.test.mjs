import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capitalize, initials } from '../src/utils/strings.mjs';

test('capitalize', () => assert.equal(capitalize('hola'), 'Hola'));
test('initials', () => assert.equal(initials('ana  maría lópez'), 'AML'));
