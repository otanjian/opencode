#include <stdio.h>

int main(int argc, char **argv) {
  if (argc != 3) return 2;
  // The current app stays in place if the filesystem cannot exchange both bundles.
  if (renamex_np(argv[1], argv[2], RENAME_SWAP) == 0) return 0;
  perror("RDAI bundle exchange");
  return 1;
}
