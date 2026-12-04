/**
 * Sharing & access UI (owner: sharing agent). Contract — props must not change:
 *  - ShareDialog({ docId, docTitle, open, onOpenChange })  Google-style share dialog
 *  - AccessGate({ docId, onGranted })                       "You need access" page with Request access
 *  - RequestEditAccessButton({ docId, role })               shown to viewers/commenters in the editor header
 *  - NotificationsBell()                                    header bell with in-app notifications
 *
 * Query keys used (invalidate after related changes): ['sharing', docId], ['doc-access', docId],
 * ['notifications', 'count'], ['notifications', 'list'].
 */
export { ShareDialog } from './ShareDialog';
export type { ShareDialogProps } from './ShareDialog';
export { AccessGate } from './AccessGate';
export type { AccessGateProps } from './AccessGate';
export { RequestEditAccessButton } from './RequestEditAccess';
export { NotificationsBell, describeNotification } from './NotificationsBell';
export { sharingKey, accessKey, notificationsCountKey, notificationsListKey } from './common';
