// 暖色玻璃罐；释放时碎片化作光散去。
// 纯装饰，含义由周围文字给出。

import './jar-release.css';

export function JarIllustration({ className, releasing = false }: { className?: string; releasing?: boolean }) {
  return (
    <svg
      className={`${className ?? ''}${releasing ? ' jar-releasing' : ''}`}
      viewBox="0 0 220 220"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="jar-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff8e8" stopOpacity="0.72" />
          <stop offset="0.5" stopColor="#f7e0ae" stopOpacity="0.5" />
          <stop offset="1" stopColor="#e6bf80" stopOpacity="0.62" />
        </linearGradient>
        <linearGradient id="jar-lid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffdf6" stopOpacity="0.98" />
          <stop offset="1" stopColor="#efd6a3" stopOpacity="0.9" />
        </linearGradient>
        <radialGradient id="jar-glow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fff4d0" stopOpacity="0.98" />
          <stop offset="0.5" stopColor="#ffd98c" stopOpacity="0.5" />
          <stop offset="1" stopColor="#ffd98c" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="jar-floor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff6dd" stopOpacity="0.55" />
          <stop offset="1" stopColor="#fff6dd" stopOpacity="0" />
        </linearGradient>
        <filter id="jar-soft" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="1.3" />
        </filter>
        <filter id="jar-shadow" x="-50%" y="-200%" width="200%" height="500%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
        <filter id="jar-haze" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="4" />
        </filter>
      </defs>

      {/* 地面：一点反光托住罐子 */}
      <ellipse cx="110" cy="192" rx="78" ry="12" fill="url(#jar-floor)" />
      <ellipse cx="110" cy="195" rx="54" ry="7" fill="#2b3a52" opacity="0.18" filter="url(#jar-shadow)" />

      <g className="jar-glass">
      {/* 罐身：暖色边 → 玻璃体 → 罐底暗部与光 */}
      <path
        d="M79 64 L79 75 C61 80 50 95 50 113 L50 165 C50 181 63 192 79 192 L141 192 C157 192 170 181 170 165 L170 113 C170 95 159 80 141 75 L141 64 Z"
        fill="none"
        stroke="#c99a58"
        strokeOpacity="0.4"
        strokeWidth="3.4"
        strokeLinejoin="round"
      />
      <path
        d="M79 64 L79 75 C61 80 50 95 50 113 L50 165 C50 181 63 192 79 192 L141 192 C157 192 170 181 170 165 L170 113 C170 95 159 80 141 75 L141 64 Z"
        fill="url(#jar-body)"
        stroke="#ffffff"
        strokeOpacity="0.8"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <ellipse cx="110" cy="186" rx="46" ry="5" fill="#a8763a" opacity="0.16" filter="url(#jar-haze)" />
      <ellipse cx="110" cy="172" rx="44" ry="22" fill="url(#jar-glow)" />

      {/* 玻璃壁厚：内圈一道更淡的白线 */}
      <path
        d="M86 80 C70 85 59 97 59 113 L59 163 C59 175 68 184 80 184 L140 184 C152 184 161 175 161 163 L161 113 C161 97 150 85 134 80"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.32"
        strokeWidth="1.2"
        strokeLinecap="round"
      />

      {/* 高光 */}
      <path d="M66 100 C61.5 112 61.5 150 66 170" stroke="#ffffff" strokeOpacity="0.85" strokeWidth="3.2" strokeLinecap="round" fill="none" />
      <path d="M72 92 C69 96 67.5 100 66.8 104" stroke="#ffffff" strokeOpacity="0.9" strokeWidth="2.2" strokeLinecap="round" fill="none" />
      <path d="M154 96 C157.5 104 158.5 112 158.5 120" stroke="#ffffff" strokeOpacity="0.5" strokeWidth="2.4" strokeLinecap="round" fill="none" />

      {/* 罐口与螺纹 */}
      <path d="M80 70 H140" stroke="#ffffff" strokeOpacity="0.6" strokeWidth="1.1" strokeLinecap="round" />
      <path d="M80 75.5 H140" stroke="#ffffff" strokeOpacity="0.42" strokeWidth="1.1" strokeLinecap="round" />
      <path d="M77 60 L77 66 L143 66 L143 60" fill="#ffffff" fillOpacity="0.3" stroke="#ffffff" strokeOpacity="0.85" strokeWidth="1.3" strokeLinejoin="round" />
      <ellipse cx="110" cy="60" rx="33" ry="5" fill="#fff9ea" fillOpacity="0.55" stroke="#ffffff" strokeOpacity="0.9" strokeWidth="1.2" />

      </g>
      {/* 掀开的盖子：斜着的玻璃片 */}
      <g className="jar-lid-motion">
      <g transform="translate(57 31) rotate(-26)">
        <path d="M-36 0 a36 9.5 0 0 0 72 0 v4.5 a36 9.5 0 0 1 -72 0 z" fill="#e6c98f" fillOpacity="0.78" stroke="#ffffff" strokeOpacity="0.75" strokeWidth="1.1" />
        <ellipse cx="0" cy="0" rx="36" ry="9.5" fill="url(#jar-lid)" stroke="#ffffff" strokeOpacity="0.9" strokeWidth="1.3" />
        <ellipse cx="0" cy="-1.5" rx="30" ry="6" fill="#ffffff" fillOpacity="0.4" />
        <ellipse cx="0" cy="-2.5" rx="10" ry="2.6" fill="#ffffff" fillOpacity="0.7" />
      </g>

      </g>
      {releasing && (
        <g className="jar-fragments" fill="#fff6dc" stroke="#fffdf5" strokeWidth="0.8">
          <path className="jar-fragment jar-fragment-1" d="M133 95 l12 -13 8 12 -11 9 z" />
          <path className="jar-fragment jar-fragment-2" d="M148 111 l14 -11 4 16 -12 4 z" />
          <path className="jar-fragment jar-fragment-3" d="M119 115 l11 -12 9 9 -8 12 z" />
          <path className="jar-fragment jar-fragment-4" d="M143 130 l12 -9 6 10 -10 8 z" />
          <path className="jar-fragment jar-fragment-5" d="M110 100 l8 -10 7 8 -6 8 z" />
          <path className="jar-fragment jar-fragment-6" d="M157 89 l7 -8 6 9 -8 5 z" />
        </g>
      )}
      {/* 升起的光 */}
      <g fill="#fff1c8">
        <rect x="109" y="26" width="2.4" height="26" rx="1.2" opacity="0.55" filter="url(#jar-haze)" />
        <rect x="128" y="38" width="1.8" height="18" rx="0.9" opacity="0.45" filter="url(#jar-haze)" />
        <rect x="90" y="44" width="1.6" height="12" rx="0.8" opacity="0.4" filter="url(#jar-haze)" />
      </g>
      <g fill="#fff3d0">
        <polygon points="101,46 105.5,35 110,46 105.5,53" opacity="0.97" filter="url(#jar-soft)" />
        <polygon points="130,62 133.5,53 137,63 133.5,68.5" opacity="0.8" filter="url(#jar-soft)" />
        <polygon points="80,80 83,74.5 86,81 83,85.5" opacity="0.62" filter="url(#jar-soft)" />
        <polygon points="118,18 120.8,12 123.6,19 120.8,22.5" opacity="0.6" filter="url(#jar-soft)" />
        <circle cx="124" cy="41" r="2.8" opacity="0.94" />
        <circle cx="92" cy="60" r="1.9" opacity="0.85" />
        <circle cx="112" cy="29" r="1.7" opacity="0.75" />
        <circle cx="146" cy="33" r="1.5" opacity="0.62" />
        <circle cx="101" cy="13" r="1.2" opacity="0.5" />
        <circle cx="72" cy="54" r="1.2" opacity="0.5" />
        <circle cx="136" cy="82" r="1.4" opacity="0.55" />
        <circle cx="158" cy="54" r="1.1" opacity="0.42" />
        <circle cx="133" cy="22" r="1" opacity="0.4" />
      </g>
    </svg>
  );
}
