import type { SkillItem } from '../data/skills.ts';
import type { SkillOverlayController } from './skillOverlay.ts';

function buildMinimalTileButton(skill: SkillItem): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'minimal-tile-btn';
  btn.setAttribute('aria-label', skill.name);

  const box = document.createElement('span');
  box.className = 'minimal-tile-box';
  if (skill.tintRgb) {
    box.style.setProperty('--tile-tint-rgb', skill.tintRgb);
    box.dataset.tinted = 'true';
  }

  if (skill.iconUrl) {
    const img = document.createElement('img');
    img.className = 'minimal-tile-icon';
    img.src = skill.iconUrl;
    img.width = 34;
    img.height = 34;
    img.alt = '';
    img.decoding = 'async';
    box.appendChild(img);
  } else {
    const fallbackGlyph = document.createElement('span');
    fallbackGlyph.className = 'minimal-tile-glyph';
    fallbackGlyph.textContent = skill.name.slice(0, 2);
    box.appendChild(fallbackGlyph);
  }

  const label = document.createElement('span');
  label.className = 'minimal-tile-name';
  label.textContent = skill.name;

  btn.append(box, label);
  return btn;
}

function readHeroCopy(): { brand: string; name: string; role: string } {
  const hero = document.querySelector<HTMLElement>('#hero-text');
  return {
    brand: hero?.querySelector('.hero-brand')?.textContent?.trim() || 'Lotervise',
    name: hero?.querySelector('.hero-name')?.textContent?.trim() || 'Andrii Perehinets',
    role: hero?.querySelector('.hero-role')?.textContent?.trim() || 'Software Developer',
  };
}

function readStatusSummary(): {
  badge: string;
  headline: string;
  metaItems: string[];
  contactLinks: HTMLAnchorElement[];
} {
  const dock = document.querySelector<HTMLElement>('#corner-widgets');
  const badge = dock?.querySelector('.status-badge span:last-child')?.textContent?.trim() || 'Available';
  const headline =
    dock?.querySelector('.status-text')?.textContent?.trim() || 'Looking for opportunities';
  const metaItems: string[] = [];
  dock?.querySelectorAll('.status-meta-row dd').forEach((dd) => {
    const value = dd.textContent?.trim();
    if (value) metaItems.push(value);
  });

  const contactLinks: HTMLAnchorElement[] = [];
  dock?.querySelectorAll<HTMLAnchorElement>('.contacts-list .contact-link').forEach((link) => {
    const cloned = link.cloneNode(true) as HTMLAnchorElement;
    cloned.className = 'minimal-contact-link';
    contactLinks.push(cloned);
  });

  return { badge, headline, metaItems, contactLinks };
}

export type MinimalFallbackReason = 'unsupported' | 'performance' | 'lost';

const FALLBACK_NOTICES: Record<MinimalFallbackReason, string> = {
  unsupported:
    'The full interactive 3D experience could not be loaded because WebGPU is unavailable on this browser or device. Displaying a lightweight minimalist version instead.',
  performance:
    'Switched to the lightweight minimalist version to keep scrolling and interaction smooth because the 3D scene ran below target frame rate on this device.',
  lost:
    'The WebGPU graphics context was interrupted by the system. Displaying the lightweight minimalist version instead.',
};

/**
 * Renders the lightweight static minimalist page used when WebGPU is unavailable, lost, or throttled.
 */
export function mountMinimalPage(
  container: HTMLElement,
  mainSkills: readonly SkillItem[],
  studyingSkills: readonly SkillItem[],
  skillOverlay: SkillOverlayController | null,
  reason: MinimalFallbackReason = 'unsupported',
): void {
  const { brand, name, role } = readHeroCopy();
  const { badge, headline, metaItems, contactLinks } = readStatusSummary();

  const topbar = document.createElement('header');
  topbar.className = 'minimal-topbar';

  const statusPill = document.createElement('div');
  statusPill.className = 'minimal-status-pill';
  const pingDot = document.createElement('span');
  pingDot.className = 'status-ping';
  pingDot.setAttribute('aria-hidden', 'true');
  const badgeText = document.createElement('span');
  badgeText.className = 'minimal-status-badge';
  badgeText.textContent = badge;
  const sepDot = document.createElement('span');
  sepDot.className = 'minimal-sep';
  sepDot.setAttribute('aria-hidden', 'true');
  sepDot.textContent = '·';
  const statusText = document.createElement('span');
  statusText.className = 'minimal-status-line';
  statusText.textContent = headline;
  statusPill.append(pingDot, badgeText, sepDot, statusText);

  const contactsNav = document.createElement('nav');
  contactsNav.className = 'minimal-contacts';
  contactsNav.setAttribute('aria-label', 'Контакти');
  for (const link of contactLinks) {
    contactsNav.appendChild(link);
  }
  topbar.append(statusPill, contactsNav);

  const main = document.createElement('main');
  main.className = 'minimal-main';

  const heroSection = document.createElement('section');
  heroSection.className = 'minimal-hero';

  const monogram = document.createElement('div');
  monogram.className = 'minimal-monogram';
  monogram.setAttribute('aria-hidden', 'true');
  const monogramText = document.createElement('span');
  monogramText.textContent = 'LTS';
  monogram.appendChild(monogramText);

  const h1 = document.createElement('h1');
  h1.className = 'minimal-brand';
  h1.textContent = brand;

  const pName = document.createElement('p');
  pName.className = 'minimal-name';
  pName.textContent = name;

  const pRole = document.createElement('p');
  pRole.className = 'minimal-role';
  pRole.textContent = role;

  heroSection.append(monogram, h1, pName, pRole);

  if (metaItems.length > 0) {
    const pMeta = document.createElement('p');
    pMeta.className = 'minimal-meta';
    pMeta.textContent = metaItems.join('  ·  ');
    heroSection.appendChild(pMeta);
  }

  main.appendChild(heroSection);

  const interactiveButtons: HTMLButtonElement[] = [];

  if (mainSkills.length > 0) {
    const skillsSection = document.createElement('section');
    skillsSection.className = 'minimal-skills';
    skillsSection.setAttribute('aria-label', 'Технології та навички');
    for (const skill of mainSkills) {
      const btn = buildMinimalTileButton(skill);
      interactiveButtons.push(btn);
      skillsSection.appendChild(btn);
    }
    main.appendChild(skillsSection);
  }

  if (studyingSkills.length > 0) {
    const studySection = document.createElement('section');
    studySection.className = 'minimal-studying';
    studySection.setAttribute('aria-label', 'Вивчаю зараз');

    const studyHeader = document.createElement('div');
    studyHeader.className = 'minimal-studying-header';

    const studyLabel = document.createElement('span');
    studyLabel.className = 'studying-label';
    studyLabel.textContent = 'Studying';

    const studyDots = document.createElement('span');
    studyDots.className = 'studying-dots';
    studyDots.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i++) {
      const dot = document.createElement('span');
      dot.className = 'studying-dot';
      studyDots.appendChild(dot);
    }
    studyHeader.append(studyLabel, studyDots);

    const studyRow = document.createElement('div');
    studyRow.className = 'minimal-studying-row';
    for (const skill of studyingSkills) {
      const btn = buildMinimalTileButton(skill);
      interactiveButtons.push(btn);
      studyRow.appendChild(btn);
    }

    studySection.append(studyHeader, studyRow);
    main.appendChild(studySection);
  }

  const footer = document.createElement('footer');
  footer.className = 'minimal-footer';
  footer.setAttribute('role', 'status');

  const noticeBox = document.createElement('div');
  noticeBox.className = 'minimal-notice';

  const infoDot = document.createElement('span');
  infoDot.className = 'minimal-notice-dot';
  infoDot.setAttribute('aria-hidden', 'true');

  const note = document.createElement('p');
  note.textContent = FALLBACK_NOTICES[reason];

  noticeBox.append(infoDot, note);
  footer.appendChild(noticeBox);

  container.replaceChildren(topbar, main, footer);
  container.hidden = false;

  skillOverlay?.useStaticButtons(interactiveButtons);
}
