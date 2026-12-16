/** Crisp inline SVG brand mark, diagonal arrow, and Ligat Ha'Al club crests. */

export function brandFlagSvg(): string {
  return `<svg viewBox="0 0 32 24" width="28" height="21" aria-hidden="true" class="ms-flag-icon">
    <path d="M2 4.5C7 1.8 11.5 1.8 16 4.5C20.5 7.2 25 7.2 30 4.5V19.5C25 22.2 20.5 22.2 16 19.5C11.5 16.8 7 16.8 2 19.5V4.5Z" fill="#E63B24"/>
    <path d="M7.5 2.7C9.3 2.4 11 2.7 12.5 3.3V18.3C11 17.7 9.3 17.4 7.5 17.7V2.7Z" fill="#161614"/>
    <path d="M18.5 5.6C20.3 6.3 22 6.6 23.8 6.3V21.3C22 21.6 20.3 21.3 18.5 20.6V5.6Z" fill="#161614"/>
  </svg>`;
}

export function arrowDiagSvg(rtl = true): string {
  // Points top-left in RTL (↖) and top-right in LTR (↗)
  return rtl
    ? `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 14.5L5.5 5.5M5.5 13V5.5H13"/></svg>`
    : `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 14.5L14.5 5.5M7 5.5H14.5V13"/></svg>`;
}

export function clubCrestSvg(club: string, size = 148): string {
  if (/hapoel tel aviv/i.test(club)) {
    return `<svg viewBox="0 0 200 220" width="${size}" height="${Math.round(size * 1.1)}" aria-hidden="true" class="ms-crest-svg">
      <!-- Two championship stars -->
      <g fill="#D91E2A">
        <polygon points="84,12 86.7,19.4 94.5,19.6 88.3,24.4 90.5,32 84,27.5 77.5,32 79.7,24.4 73.5,19.6 81.3,19.4"/>
        <polygon points="116,12 118.7,19.4 126.5,19.6 120.3,24.4 122.5,32 116,27.5 109.5,32 111.7,24.4 105.5,19.6 113.3,19.4"/>
      </g>
      <!-- Outer white & red roundel -->
      <circle cx="100" cy="126" r="82" fill="#FFFFFF" stroke="#D91E2A" stroke-width="5"/>
      <circle cx="100" cy="126" r="76" fill="#D91E2A"/>
      <circle cx="100" cy="126" r="56" fill="#FFFFFF"/>
      <circle cx="100" cy="126" r="51" fill="#D91E2A"/>
      <!-- Curved club name -->
      <defs>
        <path id="hta-top-${size}" d="M 35,126 A 65,65 0 1,1 165,126"/>
        <path id="hta-bot-${size}" d="M 46,144 A 57,57 0 0,0 154,144"/>
      </defs>
      <text fill="#FFFFFF" font-size="12.5" font-weight="800" letter-spacing="1.6" font-family="Heebo, -apple-system, sans-serif">
        <textPath href="#hta-top-${size}" startOffset="50%" text-anchor="middle">HAPOEL TEL-AVIV F.C.</textPath>
      </text>
      <!-- White lower pill for 1927 -->
      <path d="M 62,188 A 74,74 0 0,0 138,188 L 130,174 A 58,58 0 0,1 70,174 Z" fill="#FFFFFF"/>
      <text x="100" y="191" fill="#D91E2A" font-size="14" font-weight="900" text-anchor="middle" letter-spacing="1" font-family="IBM Plex Mono, monospace">1927</text>
      <!-- Stylized Hapoel athletic emblem + Hebrew wordmark -->
      <g fill="#FFFFFF">
        <circle cx="100" cy="96" r="7.5"/>
        <path d="M84,112 C90,104 110,104 116,112 L111,126 L104,126 L104,117 L96,117 L96,126 L89,126 Z"/>
        <path d="M76,105 L93,109 L91,115 L74,111 Z"/>
        <path d="M124,100 L108,108 L111,114 L127,106 Z"/>
      </g>
      <text x="100" y="148" fill="#FFFFFF" font-size="19" font-weight="900" text-anchor="middle" font-family="Heebo, Arial Hebrew, sans-serif">הפועל</text>
      <text x="100" y="164" fill="#FFFFFF" font-size="12" font-weight="700" text-anchor="middle" font-family="Heebo, Arial Hebrew, sans-serif">תל-אביב</text>
    </svg>`;
  }

  if (/maccabi tel aviv/i.test(club)) {
    return `<svg viewBox="0 0 200 220" width="${size}" height="${Math.round(size * 1.1)}" aria-hidden="true" class="ms-crest-svg">
      <!-- Five gold stars in an arc -->
      <g fill="#C9A227" stroke="#8C6B0D" stroke-width="0.9">
        <polygon points="52,44 54.1,49.8 60.2,50 55.3,53.8 57,59.7 52,56.2 47,59.7 48.7,53.8 43.8,50 49.9,49.8"/>
        <polygon points="75,27 77.1,32.8 83.2,33 78.3,36.8 80,42.7 75,39.2 70,42.7 71.7,36.8 66.8,33 72.9,32.8"/>
        <polygon points="100,20 102.4,26.6 109.4,26.8 103.8,31.1 105.8,37.8 100,33.8 94.2,37.8 96.2,31.1 90.6,26.8 97.6,26.6"/>
        <polygon points="125,27 127.1,32.8 133.2,33 128.3,36.8 130,42.7 125,39.2 120,42.7 121.7,36.8 116.8,33 122.9,32.8"/>
        <polygon points="148,44 150.1,49.8 156.2,50 151.3,53.8 153,59.7 148,56.2 143,59.7 144.7,53.8 139.8,50 145.9,49.8"/>
      </g>
      <!-- Outer gold & royal blue roundel -->
      <circle cx="100" cy="130" r="76" fill="#F2C924" stroke="#B68E14" stroke-width="3"/>
      <circle cx="100" cy="130" r="71" fill="#0B3B8C"/>
      <circle cx="100" cy="130" r="52" fill="#0D47A1" stroke="#F2C924" stroke-width="2.5"/>
      <defs>
        <path id="mta-top-${size}" d="M 38,130 A 62,62 0 1,1 162,130"/>
      </defs>
      <text fill="#F2C924" font-size="11.5" font-weight="800" letter-spacing="1.4" font-family="Heebo, -apple-system, sans-serif">
        <textPath href="#mta-top-${size}" startOffset="50%" text-anchor="middle">MACCABI TEL AVIV FC</textPath>
      </text>
      <!-- Star of David -->
      <g fill="none" stroke="#F2C924" stroke-width="4.5" stroke-linejoin="round">
        <polygon points="100,88 135,148 65,148"/>
        <polygon points="100,168 135,108 65,108"/>
      </g>
      <text x="100" y="135" fill="#F2C924" font-size="18" font-weight="900" text-anchor="middle" font-family="Heebo, Arial Hebrew, sans-serif">מכבי</text>
      <text x="100" y="191" fill="#F2C924" font-size="10.5" font-weight="800" text-anchor="middle" letter-spacing="1.2" font-family="IBM Plex Mono, monospace">SINCE 1906</text>
    </svg>`;
  }

  if (/maccabi haifa/i.test(club)) {
    return `<svg viewBox="0 0 200 220" width="${size}" height="${Math.round(size * 1.1)}" aria-hidden="true" class="ms-crest-svg">
      <path d="M100 22 L166 48 V126 C166 168 136 194 100 208 C64 194 34 168 34 126 V48 Z" fill="#007A3D" stroke="#FFFFFF" stroke-width="6"/>
      <text x="100" y="114" fill="#FFFFFF" font-size="24" font-weight="900" text-anchor="middle" font-family="Heebo, Arial Hebrew, sans-serif">מכבי</text>
      <text x="100" y="144" fill="#FFFFFF" font-size="20" font-weight="800" text-anchor="middle" font-family="Heebo, Arial Hebrew, sans-serif">חיפה</text>
      <text x="100" y="176" fill="#DDF5E6" font-size="12" font-weight="700" text-anchor="middle" font-family="IBM Plex Mono, monospace">1913</text>
    </svg>`;
  }

  if (/beitar/i.test(club)) {
    return `<svg viewBox="0 0 200 220" width="${size}" height="${Math.round(size * 1.1)}" aria-hidden="true" class="ms-crest-svg">
      <circle cx="100" cy="118" r="78" fill="#161614" stroke="#F5C400" stroke-width="6"/>
      <circle cx="100" cy="118" r="64" fill="#F5C400"/>
      <text x="100" y="116" fill="#161614" font-size="24" font-weight="900" text-anchor="middle" font-family="Heebo, Arial Hebrew, sans-serif">בית״ר</text>
      <text x="100" y="142" fill="#161614" font-size="16" font-weight="800" text-anchor="middle" font-family="Heebo, Arial Hebrew, sans-serif">ירושלים</text>
    </svg>`;
  }

  // Generic crisp monochrome crest fallback for future clubs
  const initials = club.split(/\s+/).slice(0, 2).map((w) => w[0] ?? '').join('').toUpperCase();
  return `<svg viewBox="0 0 200 220" width="${size}" height="${Math.round(size * 1.1)}" aria-hidden="true" class="ms-crest-svg">
    <circle cx="100" cy="118" r="76" fill="#161614" stroke="#FFFFFF" stroke-width="6"/>
    <text x="100" y="130" fill="#FFFFFF" font-size="42" font-weight="900" text-anchor="middle" font-family="Heebo, sans-serif">${initials || 'FC'}</text>
  </svg>`;
}
