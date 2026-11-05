import logo from '../assets/localcast-logo.png';
export function Brand({ small = false, href }: { small?: boolean; href?: string }) {
  return (
    <a
      className={`brand ${small ? 'small' : ''}`}
      href={href ?? (small ? '/ver' : '/')}
      aria-label="Localcast"
    >
      <span className="brand-icon">
        <img src={logo} alt="" width={36} height={36} />
      </span>
      <span>
        localcast<span className="brand-dot">.</span>
      </span>
    </a>
  );
}
