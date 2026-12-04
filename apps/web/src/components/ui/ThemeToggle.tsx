import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme, type ThemePref } from '@/lib/theme';
import { IconButton } from './Button';
import { Menu, MenuRadioGroup, MenuRadioItem } from './DropdownMenu';
import { cn } from './cn';

const options: Array<{ value: ThemePref; label: string; Icon: typeof Sun }> = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
];

/**
 * Theme switcher. `variant="menu"` (default) is an icon button opening a small menu;
 * `variant="segmented"` renders an inline 3-way control (for settings / menus).
 */
export function ThemeToggle({ variant = 'menu', className }: { variant?: 'menu' | 'segmented'; className?: string }) {
  const { theme, resolved, setTheme } = useTheme();

  if (variant === 'segmented') {
    return (
      <div role="radiogroup" aria-label="Theme" className={cn('inline-flex rounded-[var(--radius-md)] bg-[var(--surface-2)] p-0.5', className)}>
        {options.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={theme === value}
            aria-label={label}
            title={label}
            onClick={() => setTheme(value)}
            className={cn(
              'grid h-7 w-8 place-items-center rounded-[6px] text-[var(--muted)] transition-colors hover:text-[var(--text)]',
              theme === value && 'bg-[var(--surface)] text-[var(--text)] shadow-[var(--shadow-sm)]',
            )}
          >
            <Icon className="size-3.5" />
          </button>
        ))}
      </div>
    );
  }

  const CurrentIcon = resolved === 'dark' ? Moon : Sun;
  return (
    <Menu
      align="end"
      className="min-w-[160px]"
      trigger={
        <IconButton aria-label="Change theme" tooltip="Theme" className={className}>
          <CurrentIcon />
        </IconButton>
      }
    >
      <MenuRadioGroup value={theme} onValueChange={setTheme}>
        {options.map(({ value, label }) => (
          <MenuRadioItem key={value} value={value}>
            {label}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </Menu>
  );
}
