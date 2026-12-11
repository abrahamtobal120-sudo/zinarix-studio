import { t } from '../../i18n';

/**
 * "Tarea web" avatar: an animated character at a laptop. Cartoon characters are drawn here
 * (original art, SVG); "photo" is a picture the user chose (their own or a realistic face
 * made elsewhere), animated the same way. Idle: it breathes and blinks. Working: the hands
 * type, the screen flickers and the head nods. Everything moves with CSS (styles/06-chat.css),
 * so "Reducir movimiento" stops it.
 */

export type WebTaskAvatarId = 'none' | 'ana' | 'leo' | 'mia' | 'max' | 'photo';

export const WEB_TASK_AVATARS: WebTaskAvatarId[] = ['none', 'ana', 'leo', 'mia', 'max', 'photo'];

interface Look {
  skin: string;
  hair: string;
  shirt: string;
  style: 'bob' | 'short' | 'curly' | 'bun';
  glasses?: boolean;
}

/** The cartoon characters (colors are part of the drawing, not of the theme). */
const LOOKS: Record<Exclude<WebTaskAvatarId, 'none' | 'photo'>, Look> = {
  ana: { skin: '#f2c7a5', hair: '#3b2418', shirt: '#7c5cff', style: 'bob' },
  leo: { skin: '#c98d62', hair: '#1d1d24', shirt: '#1fa37a', style: 'short', glasses: true },
  mia: { skin: '#8d5a3b', hair: '#2a1710', shirt: '#ff7a59', style: 'curly' },
  max: { skin: '#f6d2b8', hair: '#d9a441', shirt: '#2f7fe0', style: 'bun' },
};

const AVATAR_KEY = 'zs.webTaskAvatar';
const PHOTO_KEY = 'zs.webTaskAvatarPhoto';

export function loadAvatar(): WebTaskAvatarId {
  try {
    const v = localStorage.getItem(AVATAR_KEY) as WebTaskAvatarId | null;
    return v && WEB_TASK_AVATARS.includes(v) ? v : 'none';
  } catch {
    return 'none';
  }
}

export function saveAvatar(id: WebTaskAvatarId): void {
  try {
    localStorage.setItem(AVATAR_KEY, id);
  } catch {
    // storage unavailable: the avatar lasts until the window closes
  }
}

export function loadAvatarPhoto(): string | null {
  try {
    const v = localStorage.getItem(PHOTO_KEY);
    return v && v.startsWith('data:image/') ? v : null;
  } catch {
    return null;
  }
}

/**
 * Lets the user pick a picture, makes it a 256 px square JPEG (small enough for storage) and
 * keeps it. Resolves false when nothing was chosen or the file is not an image.
 */
export function pickAvatarPhoto(): Promise<boolean> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file || !file.type.startsWith('image/')) return resolve(false);
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(false);
        // Center crop to a square.
        const side = Math.min(img.width, img.height);
        ctx.drawImage(
          img,
          (img.width - side) / 2,
          (img.height - side) / 2,
          side,
          side,
          0,
          0,
          size,
          size,
        );
        URL.revokeObjectURL(url);
        try {
          localStorage.setItem(PHOTO_KEY, canvas.toDataURL('image/jpeg', 0.85));
          resolve(true);
        } catch {
          resolve(false);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(false);
      };
      img.src = url;
    };
    input.click();
  });
}

/** The hair of a cartoon character, behind (back) or over the forehead (front). */
function Hair({ look, part }: { look: Look; part: 'back' | 'front' }) {
  const c = look.hair;
  switch (look.style) {
    case 'bob':
      return part === 'back' ? (
        <path d="M34 54 C30 20 90 20 86 54 L88 76 C80 80 40 80 32 76 Z" fill={c} />
      ) : (
        <path d="M36 50 C34 22 86 22 84 50 C80 42 74 38 66 37 C58 40 46 42 36 50 Z" fill={c} />
      );
    case 'short':
      return part === 'back' ? null : (
        <path
          d="M37 50 C34 26 50 20 62 22 C74 22 86 28 83 50 C80 42 72 38 64 38 C56 36 46 40 37 50 Z"
          fill={c}
        />
      );
    case 'curly':
      return part === 'back' ? (
        <g fill={c}>
          {[
            [40, 40],
            [50, 32],
            [62, 30],
            [74, 34],
            [82, 44],
            [36, 54],
            [84, 56],
          ].map(([x, y]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r={9} />
          ))}
        </g>
      ) : (
        <g fill={c}>
          <circle cx={48} cy={38} r={7} />
          <circle cx={60} cy={35} r={7} />
          <circle cx={72} cy={38} r={7} />
        </g>
      );
    case 'bun':
      return part === 'back' ? (
        <circle cx={60} cy={24} r={9} fill={c} />
      ) : (
        <path d="M37 50 C34 24 86 24 83 50 C76 40 66 36 60 36 C54 36 44 40 37 50 Z" fill={c} />
      );
  }
}

/** A cartoon character at its laptop. */
function Cartoon({ look }: { look: Look }) {
  return (
    <svg viewBox="0 0 120 120" className="wta-svg" aria-hidden="true">
      <circle cx={60} cy={60} r={58} className="wta-bg" />
      <g className="wta-body">
        {/* Shoulders and shirt */}
        <path d="M10 120 C12 76 108 76 110 120 Z" fill={look.shirt} />
        {/* The neckline of the shirt */}
        <path d="M52 77 L60 88 L68 77 Z" fill={look.skin} />
        <Hair look={look} part="back" />
        {/* Neck and head */}
        <rect x={54} y={66} width={12} height={12} rx={4} fill={look.skin} />
        <g className="wta-head">
          <ellipse cx={60} cy={52} rx={22} ry={24} fill={look.skin} />
          <ellipse cx={38} cy={54} rx={4} ry={6} fill={look.skin} />
          <ellipse cx={82} cy={54} rx={4} ry={6} fill={look.skin} />
          <Hair look={look} part="front" />
          <g className="wta-eyes" fill="#1b1b22">
            <ellipse cx={51} cy={54} rx={3} ry={3.6} />
            <ellipse cx={69} cy={54} rx={3} ry={3.6} />
            <circle cx={52} cy={53} r={1} fill="#ffffff" />
            <circle cx={70} cy={53} r={1} fill="#ffffff" />
          </g>
          {look.glasses && (
            <g fill="none" stroke="#1b1b22" strokeWidth={1.6}>
              <circle cx={51} cy={54} r={6.5} />
              <circle cx={69} cy={54} r={6.5} />
              <path d="M57.5 54 H62.5" />
            </g>
          )}
          <ellipse cx={45} cy={62} rx={3.5} ry={2} fill="#ff8a8a" opacity={0.45} />
          <ellipse cx={75} cy={62} rx={3.5} ry={2} fill="#ff8a8a" opacity={0.45} />
          <path
            d="M53 64 Q60 70 67 64"
            fill="none"
            stroke="#7a3b2e"
            strokeWidth={2}
            strokeLinecap="round"
          />
        </g>
      </g>
      <Laptop skin={look.skin} />
    </svg>
  );
}

/** The laptop in front, seen from behind, and the two hands on its keyboard. */
function Laptop({ skin }: { skin: string }) {
  return (
    <g className="wta-laptop">
      <path d="M30 86 H90 L94 110 H26 Z" fill="#3a3f4b" />
      <path d="M30 86 H90 L94 110 H26 Z" className="wta-screen" />
      <circle cx={60} cy={98} r={3} fill="#ffffff" opacity={0.85} />
      <rect x={20} y={110} width={80} height={5} rx={2.5} fill="#2a2e37" />
      <ellipse className="wta-hand wta-hand-l" cx={40} cy={111} rx={7} ry={4.5} fill={skin} />
      <ellipse className="wta-hand wta-hand-r" cx={80} cy={111} rx={7} ry={4.5} fill={skin} />
    </g>
  );
}

/** A picture the user chose, round, with the same laptop and typing hands in front. */
function Photo({ src }: { src: string }) {
  return (
    <svg viewBox="0 0 120 120" className="wta-svg" aria-hidden="true">
      <defs>
        <clipPath id="wta-photo-clip">
          <circle cx={60} cy={60} r={58} />
        </clipPath>
      </defs>
      <g clipPath="url(#wta-photo-clip)">
        <g className="wta-body">
          <g className="wta-head">
            <image
              href={src}
              x={2}
              y={2}
              width={116}
              height={116}
              preserveAspectRatio="xMidYMid slice"
            />
          </g>
        </g>
        <Laptop skin="#d9a98a" />
      </g>
    </svg>
  );
}

/**
 * The avatar, `size` px wide. `working` = the task runs (typing). null for "none" or a photo
 * that is missing.
 */
export function WebTaskAvatar({
  id,
  size,
  working,
  label,
  decorative = false,
}: {
  id: WebTaskAvatarId;
  size: number;
  working: boolean;
  /** Accessible name (the assistant's name); the drawing itself is decorative. */
  label?: string;
  /** Next to a text that already names it (a menu row): hidden from screen readers. */
  decorative?: boolean;
}) {
  if (id === 'none') return null;
  const photo = id === 'photo' ? loadAvatarPhoto() : null;
  if (id === 'photo' && !photo) return null;
  return (
    <span
      className={`wta${working ? ' is-working' : ''}`}
      style={{ width: size, height: size }}
      {...(decorative
        ? { 'aria-hidden': true }
        : { role: 'img', 'aria-label': label ?? t('webTaskAvatar') })}
    >
      {photo ? <Photo src={photo} /> : <Cartoon look={LOOKS[id as keyof typeof LOOKS]} />}
    </span>
  );
}
