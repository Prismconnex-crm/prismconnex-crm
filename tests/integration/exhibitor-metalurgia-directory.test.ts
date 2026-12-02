/**
 * Regression test for METALURGIA 2027's official exhibitor list (https://www.metalurgia.com.br/en/exhibitor-list/).
 *
 * Each card names the company in <b class="lx-c__n">, beside a city line and a booth line. The name class "__n"
 * was not recognised, so the whole card text became the name ("2M3D Novo Hamburgo, RS Booth D7"), and a card with a
 * letter placeholder instead of a logo got the letter prepended ("A AGREGA Guaramirim, SC Booth D68").
 *
 * CARDS is a verbatim excerpt of the live page (its first 5 of 93 cards, srcset and favourite buttons removed),
 * fetched 2026-12-01.
 */
import { describe, expect, it } from 'vitest';
import { extractDirectoryPage } from '@/lib/find-shows/exhibitor-adapters/organizer-directory';
import { siteKey } from '@/lib/find-shows/floor-plan';

const CARDS = `<ul class="lx-g" data-lx-g>
      <li class="lx-c rv" data-n="2m3d d7" data-c="novo-hamburgo" data-u="rs" data-p="br" data-s="" data-l="#">
        <a class="lx-c__a" href="/en/expositor/62632-2m3d/">
          <span class="lx-c__pl pc pc--ink"><span class="lx-c__cl"><img src="https://metalurgia.com.br/wp-content/uploads/2026/10/logo-expositor-62632-2m3d-logo-padronizada-1-300x133.jpg" alt="" width="300" height="133" loading="lazy" decoding="async"></span></span>
          <span class="lx-c__b">
            <b class="lx-c__n">2M3D</b>
            <span class="lx-c__lc">Novo Hamburgo, RS</span>
          </span>
          <span class="lx-c__st"><i>Booth</i><b>D7</b></span>
        </a>
      </li>
      <li class="lx-c rv" data-n="abinfer d60" data-c="joinville" data-u="sc" data-p="br" data-s="" data-l="A">
        <a class="lx-c__a" href="/en/expositor/62681-abinfer/">
          <span class="lx-c__pl pc pc--ink"><span class="lx-c__cl"><img src="https://metalurgia.com.br/wp-content/uploads/2026/11/logo-expositor-62681-abinfer-logo-padronizada-1-300x133.jpg" alt="" width="300" height="133" loading="lazy" decoding="async"></span></span>
          <span class="lx-c__b">
            <b class="lx-c__n">ABINFER</b>
            <span class="lx-c__lc">Joinville, SC</span>
          </span>
          <span class="lx-c__st"><i>Booth</i><b>D60</b></span>
        </a>
      </li>
      <li class="lx-c rv" data-n="aeroville a136" data-c="joinville" data-u="sc" data-p="br" data-s="" data-l="A">
        <a class="lx-c__a" href="/en/expositor/62471-aeroville/">
          <span class="lx-c__pl pc pc--ink"><span class="lx-c__cl"><img src="https://metalurgia.com.br/wp-content/uploads/2026/11/logo-expositor-62471-aeroville-ventilacao-industrial-logo-padronizada-300x133.jpg" alt="" width="300" height="133" loading="lazy" decoding="async"></span></span>
          <span class="lx-c__b">
            <b class="lx-c__n">AEROVILLE</b>
            <span class="lx-c__lc">Joinville, SC</span>
          </span>
          <span class="lx-c__st"><i>Booth</i><b>A136</b></span>
        </a>
      </li>
      <li class="lx-c rv" data-n="agrega d68" data-c="guaramirim" data-u="sc" data-p="br" data-s="" data-l="A">
        <a class="lx-c__a" href="/en/expositor/67114-agrega/">
          <span class="lx-c__pl lx-c__pl--letra pc pc--ink" aria-hidden="true">A</span>
          <span class="lx-c__b">
            <b class="lx-c__n">AGREGA</b>
            <span class="lx-c__lc">Guaramirim, SC</span>
          </span>
          <span class="lx-c__st"><i>Booth</i><b>D68</b></span>
        </a>
      </li>
      <li class="lx-c rv" data-n="alju metal blasting d36" data-c="joinville" data-u="sc" data-p="br" data-s="" data-l="A">
        <a class="lx-c__a" href="/en/expositor/62641-alju-metal-blasting/">
          <span class="lx-c__pl pc pc--ink"><span class="lx-c__cl"><img src="https://metalurgia.com.br/wp-content/uploads/2026/11/logo-expositor-62641-alju-metal-blasting-logo-padronizada-2-300x133.jpg" alt="" width="300" height="133" loading="lazy" decoding="async"></span></span>
          <span class="lx-c__b">
            <b class="lx-c__n">ALJU METAL BLASTING</b>
            <span class="lx-c__lc">Joinville, SC</span>
          </span>
          <span class="lx-c__st"><i>Booth</i><b>D36</b></span>
        </a>
      </li>
      </ul>`;

const URL_ = 'https://www.metalurgia.com.br/en/exhibitor-list/';

describe('METALURGIA exhibitor list cards', () => {
  const cards = extractDirectoryPage(`<html><body><h1>Exhibitor list METALURGIA 2027</h1>${CARDS}</body></html>`, URL_, siteKey(URL_), 3)!.cards;

  it('names each company by its name element, without city, booth or a letter placeholder', () => {
    expect(cards.map((card) => card.name)).toEqual(['2M3D', 'ABINFER', 'AEROVILLE', 'AGREGA', 'ALJU METAL BLASTING']);
  });

  it('keeps the booth and the official profile link', () => {
    expect(cards.map((card) => card.booths)).toEqual([['D7'], ['D60'], ['A136'], ['D68'], ['D36']]);
    expect(cards[0].profileUrl).toBe('https://www.metalurgia.com.br/en/expositor/62632-2m3d/');
  });
});
