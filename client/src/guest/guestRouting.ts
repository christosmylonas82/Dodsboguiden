// In guest mode every API call is answered locally, except these: signing in
// or up (how a guest leaves guest mode), the public contact form and quiz,
// and the anonymous guest statistics. Anything not listed stays in the
// browser, so a new endpoint can never leak guest data to the server by
// accident.
const SERVER_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/google-callback',
  '/auth/facebook-callback',
  '/auth/reset-password',
  '/contact',
  '/quiz/responses',
];

export function isServerPathInGuestMode(path: string): boolean {
  const pathname = path.split('?')[0];
  return SERVER_PATHS.includes(pathname) || pathname.startsWith('/stats/');
}
