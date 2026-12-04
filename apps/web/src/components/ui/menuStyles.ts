/** Shared styling for DropdownMenu / ContextMenu / Select content & items. */
export const menuContent =
  'iw-pop z-[85] min-w-[200px] overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-1 ' +
  'text-[13px] text-[var(--text)] shadow-[var(--shadow-lg)] focus:outline-none';

export const menuItem =
  'relative flex h-8 cursor-default select-none items-center gap-2.5 rounded-[5px] px-2 outline-none ' +
  'data-[highlighted]:bg-[var(--surface-hover)] data-[disabled]:pointer-events-none data-[disabled]:opacity-45 ' +
  'data-[state=open]:bg-[var(--surface-hover)] [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-[var(--muted)]';

export const menuItemDanger =
  'text-[var(--danger-fg)] data-[highlighted]:bg-[var(--danger-soft)] [&_svg]:!text-[var(--danger-fg)]';

export const menuSeparator = 'my-1 h-px bg-[var(--border)] -mx-1';
export const menuLabel = 'px-2 pb-1 pt-1.5 text-[11.5px] font-medium text-[var(--muted)]';
