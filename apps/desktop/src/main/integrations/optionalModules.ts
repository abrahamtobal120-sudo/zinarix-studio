import { analytics } from './analytics.js';
import { appStores } from './appStores.js';
import { aws } from './aws.js';
import { bambu } from './bambu.js';
import { databases } from './databases.js';
import { docsData } from './docsData.js';
import { emailApi } from './emailApi.js';
import { freeMedia } from './freeMedia.js';
import { home } from './home.js';
import { hosting } from './hosting.js';
import { jlcpcb } from './jlcpcb.js';
import { latam } from './latam.js';
import { models3d } from './models3d.js';
import { notify } from './notify.js';
import { registerOptional, type OptionalModule } from './optional.js';
import { social } from './social.js';

/**
 * Every module of the optional integrations, one per group of services. index.ts adds them
 * to the integration modules; their tools are only offered while the service is on.
 */
export const OPTIONAL_MODULES: readonly OptionalModule[] = [
  notify,
  aws,
  databases,
  hosting,
  docsData,
  analytics,
  emailApi,
  appStores,
  social,
  models3d,
  freeMedia,
  home,
  bambu,
  jlcpcb,
  latam,
];

registerOptional(...OPTIONAL_MODULES);
