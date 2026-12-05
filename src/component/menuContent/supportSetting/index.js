import { message } from '../../message';

import { PROJECT_URL } from '../../../constant';

import * as form from '../../form';

import { Link } from '../../link';

import { node } from '../../../utility/node';

const supportSetting = {};

supportSetting.support = (parent) => {

  supportSetting.support.para = node('p');

  supportSetting.support.para.innerHTML = message.get('menuContentSupportPara') || 'Text';

  supportSetting.support.linkIssue = new Link({
    text: message.get('menuContentSupportLink1'),
    href: `${PROJECT_URL}/issues`,
    openNew: true
  });

  parent.appendChild(
    node('div', [
      supportSetting.support.para,
      form.indent({
        children: [
          node('p', supportSetting.support.linkIssue.link())
        ]
      })
    ])
  );

};

export { supportSetting };
