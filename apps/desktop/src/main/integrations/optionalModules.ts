import { notify } from './notify.js';
import { registerOptional, type OptionalModule } from './optional.js';

/**
 * Every module of the optional integrations, one per group of services. index.ts adds them
 * to the integration modules; their tools are only offered while the service is on.
 */
export const OPTIONAL_MODULES: readonly OptionalModule[] = [notify];

registerOptional(...OPTIONAL_MODULES);
