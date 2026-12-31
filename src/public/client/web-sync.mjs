// Typecheck shim only: src layout differs from dist layout (app.mjs imports
// './client/web-sync.mjs' relatively so the built site works at any base
// path; tsconfig paths cannot resolve relative specifiers). The release
// builder copies the real src/client files explicitly and never ships this
// shim. Runtime in src-serve mode resolves /client/* to the real file too.
export * from '../../client/web-sync.mjs';
