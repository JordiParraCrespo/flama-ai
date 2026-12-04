import { DomainEvent, type DomainEventProps } from '@flama/backend-ddd';

/**
 * A person is no longer a member of an organization: removed by an
 * administrator, or they left. `aggregateId` is the organization.
 *
 * Staged on the transactional outbox by `OrganizationAccessRepository.revokeFor`,
 * in the same transaction that takes their roles, grants and session selection
 * there, so what another module owes the end of a membership (a credential
 * pinned to the organization, a subscription seat) is never lost to a crash
 * between the two. Nothing in the starter listens; it is the seam a module
 * that keeps something per membership listens on. Delivered at least once, so
 * a listener is idempotent, and one that must not be skipped subscribes with
 * `@OnEvent(MembershipEndedDomainEvent.name, { suppressErrors: false })` so a
 * failure reaches the outbox relay, which retries it.
 */
export class MembershipEndedDomainEvent extends DomainEvent {
  /** The account whose membership ended. */
  readonly userId: string;

  constructor(props: DomainEventProps<MembershipEndedDomainEvent>) {
    super(props);
    this.userId = props.userId;
  }
}
