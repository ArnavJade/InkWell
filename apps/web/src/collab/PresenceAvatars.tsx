import { useMemo } from 'react';
import { type PresenceUser } from './useCollab';
import { cn } from '@/components/ui/cn';
import { avatarTextColor } from '@/components/ui/Avatar';

interface PresenceAvatarsProps {
  session: {
    users: PresenceUser[];
    provider: any;
  };
  onFollow: (userId: string) => void;
}

const MAX_VISIBLE = 5;

export function PresenceAvatars({ session, onFollow }: PresenceAvatarsProps) {
  const users = useMemo(() => {
    const sorted = [...session.users].sort((a, b) => a.name.localeCompare(b.name));
    return sorted;
  }, [session.users]);

  const visible = users.slice(0, MAX_VISIBLE);
  const hiddenCount = users.length - MAX_VISIBLE;

  const getColor = (name: string) => {
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
    const hue = Math.abs(hash) % 360;
    return `hsl(${hue}, 65%, 50%)`;
  };

  return (
    <div className="ink-presence-avatars" role="group" aria-label="Collaborators">
      <div className="ink-presence-avatars__stack">
        {visible.map((user, i) => (
          <button
            key={user.id}
            type="button"
            className={cn('ink-presence-avatar', i > 0 && 'ink-presence-avatar--stacked')}
            style={{
              zIndex: MAX_VISIBLE - i,
              borderColor: user.color,
            }}
            onClick={() => onFollow(user.id)}
            aria-label={user.name + (user.aiWriting ? ' (AI writing)' : '')}
            title={user.name + (user.aiWriting ? ' (AI writing)' : '')}
          >
            {user.avatarUrl ? (
              <img src={user.avatarUrl} alt="" className="ink-presence-avatar__img" />
            ) : (
              <span className="ink-presence-avatar__initial" style={{ backgroundColor: user.color, color: avatarTextColor(user.color) }}>
                {user.name.charAt(0).toUpperCase()}
              </span>
            )}
            {user.aiWriting && (
              <span className="ink-presence-avatar__ai" aria-label="AI writing">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
                  <polygon points="20 21 12 15 4 21 4 13 0 7 12 3 24 7 20 13 20 21" />
                </svg>
              </span>
            )}
          </button>
        ))}
        {hiddenCount > 0 && (
          <button
            type="button"
            className={cn('ink-presence-avatar', 'ink-presence-avatar--stacked', 'ink-presence-avatar--more')}
            aria-label={`${hiddenCount} more collaborators`}
          >
            <span className="ink-presence-avatar__more-text">+{hiddenCount}</span>
          </button>
        )}
      </div>
    </div>
  );
}