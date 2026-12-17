/* Entry point of the domain. The collections start empty: the app fills them from MongoDB
 * (snapshot.ts, fromDocs) and the seed script builds them with buildWorld() (world.ts). */
export { buildWorld } from './world';
export * from './snapshot';
export * from './dates';
export * from './text';
export * from './seed';
export * from './people';
export * from './catalogs';
export * from './outcomes';
export * from './rules';
export * from './audiences';
export * from './profiles';
export * from './campaigns';
export * from './data';
export * from './engine';
export * from './metrics';
export * from './phone';
export * from './report';
export * from './handoff';
export * from './contact-edit';
export * from './monday';
export * from './mail';
export * from './demo';
