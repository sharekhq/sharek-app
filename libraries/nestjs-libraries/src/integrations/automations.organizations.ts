import { Logger } from '@nestjs/common';
import { automationsEnabled } from '@gitroom/helpers/utils/automations.enabled';

// Fork-only (Sharek): SHAREK_AUTOMATIONS_ORGANIZATIONS is a comma-separated
// list of the organization ids that have automations while Meta reviews their
// permissions. It only narrows automationsEnabled(), it never turns them on.
// Blank means no list: every organization has them. Anything else is a list,
// ' , ' and a list of only wrong entries too: those open automations to
// nobody, a typo never opens them to everyone.
const logger = new Logger('AutomationsOrganizations');
const warnedAllowLists = new Set<string>();
const organizationIdFormat =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function automationsEnabledFor(
  organizationId?: string,
  allowList = process.env.SHAREK_AUTOMATIONS_ORGANIZATIONS
): boolean {
  const raw = (allowList || '').trim();
  if (!raw) {
    return automationsEnabled();
  }

  const listed = raw
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

  if (!warnedAllowLists.has(raw)) {
    warnedAllowLists.add(raw);
    for (const entry of listed) {
      if (!organizationIdFormat.test(entry)) {
        logger.warn(
          `SHAREK_AUTOMATIONS_ORGANIZATIONS entry "${entry}" is not an organization id and will be ignored`
        );
      }
    }
  }

  return (
    automationsEnabled() &&
    !!organizationId &&
    listed.includes(organizationId.toLowerCase())
  );
}
