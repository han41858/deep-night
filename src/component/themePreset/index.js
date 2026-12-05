import { acrid } from './acrid';
import { app } from './app';
import { nightTab } from './nighttab';
import { azure } from './azure';
import { bean } from './bean';
import { black } from './black';
import { corsair } from './corsair';
import { dash } from './dash';
import { deco } from './deco';
import { earthquake } from './earthquake';
import { funkadelic } from './funkadelic';
import { grimm } from './grimm';
import { lex } from './lex';
import { mint } from './mint';
import { nord } from './nord';
import { pumpkin } from './pumpkin';
import { savage } from './savage';
import { snow } from './snow';
import { sol } from './sol';
import { steel } from './steel';
import { terra } from './terra';
import { white } from './white';

const themePreset = {};

themePreset.get = () => {
  return [
    app,
    nightTab,
    black,
    white,
    acrid,
    azure,
    bean,
    corsair,
    dash,
    deco,
    earthquake,
    funkadelic,
    grimm,
    lex,
    mint,
    nord,
    pumpkin,
    savage,
    snow,
    sol,
    steel,
    terra
  ];
};

export { themePreset };
