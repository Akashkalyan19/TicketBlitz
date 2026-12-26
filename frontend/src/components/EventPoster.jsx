/**
 * Bespoke geometric SVG poster artwork per event theme — crisp at any resolution,
 * zero external image flakiness (works completely offline in Docker demos).
 */
const THEMES = {
  kinetic: {
    bg: "linear-gradient(135deg, #12100e 0%, #4b1811 52%, #e63b20 100%)",
    accent: "#ffb4a2",
    pattern: "rings",
  },
  concert: {
    bg: "linear-gradient(135deg, #1a1210 0%, #582018 55%, #e63b20 100%)",
    accent: "#fed7aa",
    pattern: "rings",
  },
  summit: {
    bg: "linear-gradient(135deg, #0b1120 0%, #172554 55%, #2563eb 100%)",
    accent: "#93c5fd",
    pattern: "grid",
  },
  conference: {
    bg: "linear-gradient(135deg, #0f172a 0%, #1e3a8a 60%, #3b82f6 100%)",
    accent: "#bfdbfe",
    pattern: "grid",
  },
  imax: {
    bg: "linear-gradient(135deg, #0f0e0d 0%, #2b2723 58%, #9a7b4f 100%)",
    accent: "#fde68a",
    pattern: "aperture",
  },
  cinema: {
    bg: "linear-gradient(135deg, #141413 0%, #2c2a27 60%, #78716c 100%)",
    accent: "#e7e5e4",
    pattern: "aperture",
  },
  courtside: {
    bg: "linear-gradient(135deg, #032118 0%, #065f46 58%, #10b981 100%)",
    accent: "#a7f3d0",
    pattern: "court",
  },
  sports: {
    bg: "linear-gradient(135deg, #06281e 0%, #047857 60%, #34d399 100%)",
    accent: "#a7f3d0",
    pattern: "court",
  },
  synth: {
    bg: "linear-gradient(135deg, #161021 0%, #3b1d60 55%, #9333ea 100%)",
    accent: "#e9d5ff",
    pattern: "waves",
  },
  neon: {
    bg: "linear-gradient(135deg, #0a0f1c 0%, #1e293b 48%, #f97316 100%)",
    accent: "#fdba74",
    pattern: "perspective",
  },
};

function PosterGeometry({ pattern, accent }) {
  if (pattern === "rings") {
    return (
      <svg className="absolute inset-0 w-full h-full opacity-25" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice">
        {[30, 62, 94, 126, 158, 190].map((r) => (
          <circle key={r} cx="310" cy="145" r={r} fill="none" stroke={accent} strokeWidth="1.2" />
        ))}
        <line x1="0" y1="210" x2="400" y2="90" stroke={accent} strokeWidth="1" opacity="0.5" />
      </svg>
    );
  }
  if (pattern === "grid") {
    return (
      <svg className="absolute inset-0 w-full h-full opacity-22" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice">
        {Array.from({ length: 12 }).map((_, i) => (
          <line key={`v${i}`} x1={i * 36} y1="0" x2={i * 36} y2="260" stroke={accent} strokeWidth="0.7" />
        ))}
        {Array.from({ length: 8 }).map((_, i) => (
          <line key={`h${i}`} x1="0" y1={i * 36} x2="400" y2={i * 36} stroke={accent} strokeWidth="0.7" />
        ))}
        <rect x="216" y="72" width="108" height="108" fill="none" stroke={accent} strokeWidth="1.5" />
        <rect x="244" y="100" width="52" height="52" fill={accent} fillOpacity="0.18" />
      </svg>
    );
  }
  if (pattern === "aperture") {
    return (
      <svg className="absolute inset-0 w-full h-full opacity-25" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice">
        <rect x="20" y="30" width="360" height="200" rx="4" fill="none" stroke={accent} strokeWidth="1" />
        <line x1="20" y1="68" x2="380" y2="68" stroke={accent} strokeWidth="0.8" strokeDasharray="4 6" />
        <line x1="20" y1="192" x2="380" y2="192" stroke={accent} strokeWidth="0.8" strokeDasharray="4 6" />
        <circle cx="290" cy="130" r="56" fill="none" stroke={accent} strokeWidth="1.5" />
        <circle cx="290" cy="130" r="22" fill={accent} fillOpacity="0.2" />
      </svg>
    );
  }
  if (pattern === "court") {
    return (
      <svg className="absolute inset-0 w-full h-full opacity-25" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice">
        <rect x="30" y="28" width="340" height="204" fill="none" stroke={accent} strokeWidth="1.3" />
        <line x1="200" y1="28" x2="200" y2="232" stroke={accent} strokeWidth="1.3" />
        <circle cx="200" cy="130" r="46" fill="none" stroke={accent} strokeWidth="1.3" />
        <path d="M 30 70 A 65 65 0 0 1 30 190" fill="none" stroke={accent} strokeWidth="1.1" />
        <path d="M 370 70 A 65 65 0 0 0 370 190" fill="none" stroke={accent} strokeWidth="1.1" />
      </svg>
    );
  }
  if (pattern === "waves") {
    return (
      <svg className="absolute inset-0 w-full h-full opacity-30" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <path
            key={i}
            d={`M 0 ${75 + i * 24} Q 100 ${30 + i * 24}, 200 ${75 + i * 24} T 400 ${75 + i * 24}`}
            fill="none"
            stroke={accent}
            strokeWidth="1.2"
          />
        ))}
      </svg>
    );
  }
  return (
    <svg className="absolute inset-0 w-full h-full opacity-28" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice">
      {[0, 40, 80, 120, 160, 200, 240, 280, 320, 360, 400].map((x) => (
        <line key={x} x1="200" y1="90" x2={x} y2="260" stroke={accent} strokeWidth="0.9" />
      ))}
      {[120, 148, 180, 218].map((y) => (
        <line key={y} x1="0" y1={y} x2="400" y2={y} stroke={accent} strokeWidth="0.9" />
      ))}
    </svg>
  );
}

export default function EventPoster({ themeKey, category, className = "", children }) {
  const normalized = (themeKey || category || "concert").toLowerCase();
  const theme = THEMES[normalized] || THEMES.concert;

  return (
    <div
      className={`relative overflow-hidden text-white ${className}`}
      style={{ background: theme.bg }}
    >
      <PosterGeometry pattern={theme.pattern} accent={theme.accent} />
      <div className="relative z-10 h-full flex flex-col justify-between">
        {children}
      </div>
    </div>
  );
}
