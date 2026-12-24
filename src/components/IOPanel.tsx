import React from 'react';
import { DECK } from '../blueprint/boat.ts';
import { GROW_LIGHT_RADIUS, HEATER_RADIUS, SPRINKLER_DRAIN, SPRINKLER_RADIUS } from '../blueprint/iosim.ts';
import type { IOSimulation } from '../blueprint/iosim.ts';
import type { DeployableKind } from '../blueprint/types.ts';
import { t } from '../i18n/index.ts';

const num = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const hours = (h: number) => (h >= 48 ? t('{n} сут', { n: num(h / 24) }) : h >= 1 ? t('{n} ч', { n: num(h) }) : t('{n} мин', { n: Math.max(1, Math.round(h * 60)) }));

const IOPanel: React.FC<{ sim: IOSimulation }> = ({ sim }) => {
  const order = new Map<string, number>(), total = new Map<DeployableKind, number>();
  for (const d of [...sim.devices.values(), ...sim.planters]) {
    if (order.has(d.id)) continue;
    const k = (total.get(d.kind) ?? 0) + 1;
    total.set(d.kind, k);
    order.set(d.id, k);
  }
  const name = (kind: DeployableKind, id: string) => `${DECK[kind]?.label ?? kind}${(total.get(kind) ?? 0) > 1 ? ` №${order.get(id)}` : ''}`;
  const wireNo = new Map([...sim.wires.keys()].map((id, i) => [id, i + 1]));
  const off = sim.consumers.filter(c => !c.powered);
  const dry = sim.sprinklers.filter(s => !s.powered);
  const hasPower = sim.sources.length > 0 || sim.batteries.length > 0 || sim.consumers.length > 0;
  const hasWater = sim.water.length > 0 || sim.sprinklers.length > 0;
  return (
    <section className="cost">
      {hasPower && (
        <>
          <div className="bp__section-title">{t('Электричество')}</div>
          <ul className="boat__checks">
            {sim.sources.map(s => (
              <li key={s.id} className={s.max > 0 ? 'boat__check--ok' : 'boat__check--bad'}>{name(s.kind, s.id)}: {t('занято {used} из {max}', { used: s.used, max: s.max })}</li>
            ))}
            {sim.batteries.map(b => (
              <li key={b.id} className={b.drain > b.charge ? 'boat__check--bad' : 'boat__check--ok'}>
                {name(b.kind, b.id)}: {t('заряд +{c}/с, расход {d}/с', { c: num(b.charge), d: num(b.drain) })}
                {b.hours !== null && (b.drain > b.charge ? t(' · полной хватит на {h}', { h: hours(b.hours) }) : t(' · с нуля зарядится за {h}', { h: hours(b.hours) }))}
              </li>
            ))}
            {sim.consumers.length > 0 && (
              <li className={off.length ? 'boat__check--bad' : 'boat__check--ok'}>{off.length ? '✗' : '✓'} {t('Запитано потребителей: {a} из {b}', { a: sim.consumers.length - off.length, b: sim.consumers.length })}</li>
            )}
            {off.map(c => (
              <li key={c.id} className="boat__check--bad">{name(c.kind, c.id)}: {t('нужно {need}, приходит {got}', { need: c.need ?? '', got: c.kind === 'powered-water-purifier' ? c.inputs[1] ?? 0 : c.inputs[0] ?? 0 })}</li>
            ))}
          </ul>
        </>
      )}
      {hasWater && (
        <>
          <div className="bp__section-title">{t('Вода')}</div>
          <ul className="boat__checks">
            {sim.water.map(w => (
              <li key={w.id} className={w.hours !== null ? 'boat__check--bad' : 'boat__check--ok'}>
                {name(w.kind, w.id)}: {t('приток {p}/с, расход {d}/с', { p: num(w.perSec), d: num(w.drain) })}
                {w.hours !== null && t(' · запаса {c} хватит на {h}', { c: w.capacity, h: hours(w.hours) })}
              </li>
            ))}
            {sim.sprinklers.length > 0 && (
              <li className={dry.length ? 'boat__check--bad' : 'boat__check--ok'}>{dry.length ? '✗' : '✓'} {t('Работает разбрызгивателей: {a} из {b}', { a: sim.sprinklers.length - dry.length, b: sim.sprinklers.length })}</li>
            )}
            {sim.gravity.map(g => (
              <li key={g.wire} className="boat__check--bad">{t('Шланг №{n}: подъём {r} м без насоса, вода не пойдёт (самотёком — не выше 1 м)', { n: wireNo.get(g.wire) ?? 0, r: num(g.rise) })}</li>
            ))}
          </ul>
        </>
      )}
      {sim.planters.length > 0 && (
        <>
          <div className="bp__section-title">{t('Грядки')}</div>
          <ul className="boat__checks">
            {sim.planters.map(p => (
              <li key={p.id} className={p.water.length ? 'boat__check--ok' : 'boat__check--bad'}>
                {name(p.kind, p.id)}: {p.water.length ? t('полив от {n}', { n: p.water.length }) : t('без полива')} · {p.light.length ? t('лампа есть') : t('без лампы')} · {p.heat.length ? t('обогрев есть') : t('без обогрева')}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="cost__note">
        {t('Расчёт по правилам игры: сплиттер делит поровну, потребитель пропускает дальше вход минус своё потребление, аккумулятор берёт до 4× своего выхода и копит 80 %. Выключатели и таймеры считаются включёнными, кнопки и датчики — без срабатывания, солнце в зените, ветер средний, бочки полные. Разбрызгиватель берёт {drain} воды в секунду и поливает в {sr} м, лампа светит растениям в {lr} м, обогреватель греет в {hr} м.', { drain: SPRINKLER_DRAIN, sr: SPRINKLER_RADIUS, lr: GROW_LIGHT_RADIUS, hr: HEATER_RADIUS })}
      </p>
    </section>
  );
};

export default IOPanel;
