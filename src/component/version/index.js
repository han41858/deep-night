import manifest from '../../manifest.json';

export const version = {};

version.number = '7.6.0';

// Upstream release baseline, independent of the data schema and product release.
version.upstream = '7.6.0';

// The data schema version stays compatible with upstream nightTab.
version.name = manifest.version_name;

version.compare = (a, b) => {

  let pa = a.split('.');

  let pb = b.split('.');

  for (let i = 0; i < 3; i++) {

    let na = Number(pa[i]);

    let nb = Number(pb[i]);

    if (na > nb) {
      return 1;
    }

    if (nb > na) {
      return -1;
    }

    if (!isNaN(na) && isNaN(nb)) {
      return 1;
    }

    if (isNaN(na) && !isNaN(nb)) {
      return -1;
    }

  }

  return 0;
};
