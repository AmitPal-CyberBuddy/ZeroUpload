/**
 * Public surface of the Authorized Upload Test Fixture Generator.
 *
 * Everything the workbench needs is re-exported here so UI code imports one
 * module and the internals stay free to move.
 */

export * from './types';
export * from './limits';
export * from './safety';
export * from './markers';
export * from './filenames';
export * from './mimes';
export * from './sizes';
export * from './generate';
export * from './manifest';
export * from './bundle';
export {
  buildTemplate,
  markerAppliedFor,
  supportsActiveMarker,
  supportsCanary,
  ACTIVE_MARKER_TEMPLATES,
  CANARY_TEMPLATES,
  TEMPLATE_IDS,
} from './templates';
