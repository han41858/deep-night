import { easterEgg } from '../easterEgg';

import { node } from '../../utility/node';

import './index.css';

export const Logo = function() {

  this.element = {
    logo: node('div|class:logo'),
    svg: '<svg class="logo-shapes" viewBox="0 0 512 512" version="1.1" xmlns="http://www.w3.org/2000/svg">' +
      '<circle cx="256" cy="256" r="256" class="logo-circle"/>' +
      '<g transform="translate(256 256) scale(2.88) translate(-64 -64)">' +
      '<path d="M52.44 18.31A50 50 0 1 0 105.6 83.29A42 42 0 0 1 52.44 18.31Z" class="logo-moon"/>' +
      '<path d="M96 16Q99.5 30.5 114 34Q99.5 37.5 96 52Q92.5 37.5 78 34Q92.5 30.5 96 16Z" class="logo-star"/>' +
      '</g>' +
      '</svg>'
  };

  this.assemble = () => {

    this.element.logo.innerHTML = this.element.svg;

  };

  this.bind = () => {

    this.element.logo.addEventListener('dblclick', () => { easterEgg.toaster.bind.add(); });

  };

  this.logo = () => {
    return this.element.logo;
  };

  this.assemble();

  this.bind();

};
