/**
 * Whether this person may change that account, where the caller's permissions
 * only say that they may change accounts. Asked by every command that writes
 * to somebody else's account, in this module or another.
 */
export interface AccountChangePort {
  /**
   * Refuses (`USER_005`) anyone but a superadmin a superadmin's account. No
   * actor is an internal caller, trusted as `RoleGrantPolicy` trusts one.
   */
  assertMayChange(actorId: string | undefined, targetId: string): Promise<void>;
}
