'use client';
// R34: the bench holds several integrations. Logo = Home; the switcher picks the integration; links follow it.
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const SECTIONS = [
  { id: 'cards', label: 'Cards', home: '/transaction', links: [['/transaction', 'New transaction'], ['/cards', 'Saved cards'], ['/orders', 'Orders'], ['/tokens', 'Token inquiry'], ['/lookup', 'Lookup'], ['/callbacks', 'Callbacks']] },
  { id: 'payglocal', label: 'PayGlocal', home: '/payglocal', links: [['/payglocal', 'New payment'], ['/payglocal/webhooks', 'Webhooks']] },
];

export function sectionOf(path) {
  if (!path || path === '/' || path.startsWith('/admin')) return null;
  return path.startsWith('/payglocal') ? 'payglocal' : 'cards';
}

export default function HeaderNav({ isAdmin }) {
  const path = usePathname();
  const cur = sectionOf(path);
  const sec = SECTIONS.find((s) => s.id === cur);
  return (
    <>
      <Link href="/" className="logo">Gateway test bench</Link>
      <nav className="switch" aria-label="Integration">
        {SECTIONS.map((s) => <Link key={s.id} href={s.home} className={s.id === cur ? 'on' : ''} aria-current={s.id === cur ? 'page' : undefined}>{s.label}</Link>)}
      </nav>
      {sec?.links.map(([href, label]) => <Link key={href} href={href} className={path === href ? 'here' : ''}>{label}</Link>)}
      {isAdmin && <Link href="/admin" className={path.startsWith('/admin') ? 'here' : ''}>Admin</Link>}
    </>
  );
}
