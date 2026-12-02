type Auth = { signOut(options: { scope: 'local' }): Promise<{ error: unknown }> };

export async function signOutOnDevice(auth: Auth, clearPendingProof: () => void) {
  clearPendingProof();
  // The pinned SDK removes the old session before its network request. Never
  // clear session storage in a later finally: a new sign-in may already own it.
  const result = await auth.signOut({ scope: 'local' });
  if (result.error) throw new Error('Server sign-out could not be confirmed.');
}
