import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

const QR_AVATAR_OPTIONS = [
  { background: '#ffead6', shirt: '#d86a31', hair: '#44312b', skin: '#d89976', style: 0 },
  { background: '#e0efdd', shirt: '#62815b', hair: '#3c3935', skin: '#e8b592', style: 1 },
  { background: '#e1eaf8', shirt: '#426eac', hair: '#333647', skin: '#c88565', style: 0 },
  { background: '#f3e1ee', shirt: '#96638f', hair: '#382739', skin: '#efb892', style: 1 },
];
export function ContactAvatar({ name, avatar, className }: { name: string; avatar?: number; className?: string }) {
  const swatch = avatar === undefined ? undefined : QR_AVATAR_OPTIONS[avatar];
  const svg = swatch && `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${swatch.background}"/>${swatch.style ? `<path d="M14 27a18 19 0 1 1 36 0v26H14z" fill="${swatch.hair}"/>` : ''}<path d="M5 64c2-13 13-20 27-20s25 7 27 20" fill="${swatch.shirt}"/><path d="M27 37h10v11q-5 6-10 0z" fill="${swatch.skin}"/><ellipse cx="32" cy="28" rx="14" ry="17" fill="${swatch.skin}"/><path d="M18 28q-5-21 14-21 16 0 15 21l-5-5-5-8q-9 9-17 9z" fill="${swatch.hair}"/><circle cx="27" cy="29" r="1.3" fill="#302528"/><circle cx="37" cy="29" r="1.3" fill="#302528"/><path d="M28 36q4 4 8 0" fill="none" stroke="#923f40" stroke-width="1.4" stroke-linecap="round"/></svg>`;
  return <Avatar className={className}>{svg && <AvatarImage src={`data:image/svg+xml,${encodeURIComponent(svg)}`} alt={`Avatar ${name}`} />}<AvatarFallback>{name.slice(0, 1)}</AvatarFallback></Avatar>;
}

