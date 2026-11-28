import * as Tone from 'tone';
import type { Loader } from '../../botanica/audio/loader';
import { sampleById } from '../../botanica/manifest';
import type { BedVoice } from '../types';
import type { RitualBus } from './bus';

/** 很小聲；再乘上素材自己的 gainDb（manifest 把各段環境錄音拉到差不多的響度） */
const BED_BASE = 0.12;

/** 風底（spec §6）：bed 類別的第一段環境錄音循環 → 低通 800 Hz → bed 那一路。沒載好就等載好再開始 */
export class Bed implements BedVoice {
  private readonly player = new Tone.Player({ loop: true, fadeIn: 2 });
  private readonly lp = new Tone.Filter({ frequency: 800, type: 'lowpass', rolloff: -24 });
  private readonly vol = new Tone.Gain(BED_BASE);
  private started = false;
  private disposed = false;

  constructor(
    bus: RitualBus,
    private readonly loader: Loader,
  ) {
    this.player.chain(this.lp, this.vol, bus.channel('bed'));
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    if (this.loader.ready('bed')) this.begin();
    else void this.loader.loadRole('bed').then(() => this.begin());
  }

  private begin(): void {
    if (this.disposed) return;
    const id = this.loader.loadedIds('bed')[0];
    const buf = id ? this.loader.get(id) : undefined;
    if (!id || !buf) return;
    this.vol.gain.value = BED_BASE * Tone.dbToGain(sampleById(id)?.gainDb ?? 0);
    this.player.buffer = buf;
    this.player.start();
  }

  dispose(): void {
    this.disposed = true;
    this.player.dispose();
    this.lp.dispose();
    this.vol.dispose();
  }
}
