export const TERMIOS_H = String.raw`#pragma once
typedef unsigned int tcflag_t;
typedef unsigned char cc_t;
typedef unsigned int speed_t;

#define NCCS 32
struct termios {
  tcflag_t c_iflag;
  tcflag_t c_oflag;
  tcflag_t c_cflag;
  tcflag_t c_lflag;
  cc_t c_line;
  cc_t c_cc[NCCS];
  speed_t c_ispeed;
  speed_t c_ospeed;
};

#define VINTR 0
#define VQUIT 1
#define VERASE 2
#define VKILL 3
#define VEOF 4
#define VTIME 5
#define VMIN 6
#define VSTART 8
#define VSTOP 9
#define VSUSP 10

#define IGNBRK 0000001
#define BRKINT 0000002
#define IGNPAR 0000004
#define PARMRK 0000010
#define INPCK 0000020
#define ISTRIP 0000040
#define INLCR 0000100
#define IGNCR 0000200
#define ICRNL 0000400
#define IXON 0002000
#define IXANY 0004000
#define IXOFF 0010000

#define OPOST 0000001
#define ONLCR 0000004

#define CSIZE 0000060
#define CS5 0000000
#define CS6 0000020
#define CS7 0000040
#define CS8 0000060
#define CSTOPB 0000100
#define CREAD 0000200
#define PARENB 0000400
#define PARODD 0001000
#define HUPCL 0002000
#define CLOCAL 0004000

#define ISIG 0000001
#define ICANON 0000002
#define ECHO 0000010
#define ECHOE 0000020
#define ECHOK 0000040
#define ECHONL 0000100
#define NOFLSH 0000200
#define TOSTOP 0000400
#define IEXTEN 0100000

#define B0 0000000
#define B9600 0000015
#define B38400 0000017

#define TCSANOW 0
#define TCSADRAIN 1
#define TCSAFLUSH 2

#define TCIFLUSH 0
#define TCOFLUSH 1
#define TCIOFLUSH 2

int tcgetattr(int, struct termios *);
int tcsetattr(int, int, const struct termios *);
int tcflush(int, int);
int tcdrain(int);
void cfmakeraw(struct termios *);
speed_t cfgetispeed(const struct termios *);
speed_t cfgetospeed(const struct termios *);
int cfsetispeed(struct termios *, speed_t);
int cfsetospeed(struct termios *, speed_t);
`;

export const IOCTL_H = String.raw`#pragma once
#include_next <sys/ioctl.h>

struct winsize {
  unsigned short ws_row;
  unsigned short ws_col;
  unsigned short ws_xpixel;
  unsigned short ws_ypixel;
};

#define TIOCGWINSZ 0x5413
int __mv_ioctl(int, int, ...);
#define ioctl __mv_ioctl
`;

export const HOOKS_H = String.raw`#pragma once
#include <stdlib.h>
#include <string.h>

void *__mv_malloc(size_t);
void *__mv_calloc(size_t, size_t);
void *__mv_realloc(void *, size_t);
void __mv_free(void *);
char *__mv_strdup(const char *);
char *__mv_strndup(const char *, size_t);

#define malloc __mv_malloc
#define calloc __mv_calloc
#define realloc __mv_realloc
#define free __mv_free
#define strdup __mv_strdup
#define strndup __mv_strndup
`;

export const RUNTIME_C = String.raw`#include <termios.h>
#include <sys/ioctl.h>
#include <errno.h>
#include <stdarg.h>
#include <stdlib.h>
#include <string.h>

#define MV_IMPORT(name) __attribute__((import_module("mv"), import_name(#name)))

MV_IMPORT(winsize) int __mv_winsize(void);
MV_IMPORT(termmode) void __mv_termmode(unsigned int lflag, unsigned int oflag);

static struct termios mv_term = {
  .c_iflag = ICRNL | IXON,
  .c_oflag = OPOST | ONLCR,
  .c_cflag = CS8 | CREAD,
  .c_lflag = ISIG | ICANON | ECHO | ECHOE | ECHOK | IEXTEN,
  .c_cc = { [VINTR] = 3, [VQUIT] = 28, [VERASE] = 127, [VKILL] = 21, [VEOF] = 4, [VMIN] = 1 },
  .c_ispeed = B38400,
  .c_ospeed = B38400,
};

static int mv_tty(int fd) {
  if (fd < 0 || fd > 2) {
    errno = fd < 0 ? EBADF : ENOTTY;
    return 0;
  }
  return 1;
}

int tcgetattr(int fd, struct termios *t) {
  if (!mv_tty(fd)) return -1;
  *t = mv_term;
  return 0;
}

int tcsetattr(int fd, int action, const struct termios *t) {
  (void)action;
  if (!mv_tty(fd)) return -1;
  mv_term = *t;
  __mv_termmode(t->c_lflag, t->c_oflag);
  return 0;
}

int tcflush(int fd, int queue) {
  (void)queue;
  return mv_tty(fd) ? 0 : -1;
}

int tcdrain(int fd) {
  return mv_tty(fd) ? 0 : -1;
}

void cfmakeraw(struct termios *t) {
  t->c_iflag &= ~(IGNBRK | BRKINT | PARMRK | ISTRIP | INLCR | IGNCR | ICRNL | IXON);
  t->c_oflag &= ~OPOST;
  t->c_lflag &= ~(ECHO | ECHONL | ICANON | ISIG | IEXTEN);
  t->c_cflag &= ~(CSIZE | PARENB);
  t->c_cflag |= CS8;
  t->c_cc[VMIN] = 1;
  t->c_cc[VTIME] = 0;
}

speed_t cfgetispeed(const struct termios *t) { return t->c_ispeed; }
speed_t cfgetospeed(const struct termios *t) { return t->c_ospeed; }
int cfsetispeed(struct termios *t, speed_t s) { t->c_ispeed = s; return 0; }
int cfsetospeed(struct termios *t, speed_t s) { t->c_ospeed = s; return 0; }

#undef ioctl
int __mv_ioctl(int fd, int request, ...) {
  va_list ap;
  va_start(ap, request);
  void *arg = va_arg(ap, void *);
  va_end(ap);
  if (request != TIOCGWINSZ) return ioctl(fd, request, arg);
  if (!mv_tty(fd)) return -1;
  struct winsize *w = arg;
  int size = __mv_winsize();
  w->ws_row = (unsigned short)(size >> 16);
  w->ws_col = (unsigned short)(size & 0xffff);
  w->ws_xpixel = 0;
  w->ws_ypixel = 0;
  return 0;
}

#ifdef __MV_DEBUG
#undef malloc
#undef calloc
#undef realloc
#undef free
#undef strdup
#undef strndup

MV_IMPORT(step) void __mv_step(int frame_base, int row);
MV_IMPORT(enter) void __mv_enter(int stack_pointer, int func);
MV_IMPORT(leave) void __mv_leave(void);
MV_IMPORT(heap_alloc) void __mv_heap_alloc(void *p, size_t size, void *old);
MV_IMPORT(heap_free) void __mv_heap_free(void *p);

__attribute__((export_name("__mv_keep"))) void __mv_keep(void) {
  __mv_step(0, 0);
  __mv_enter(0, 0);
  __mv_leave();
}

void *__mv_malloc(size_t n) {
  void *p = malloc(n);
  if (p) __mv_heap_alloc(p, n, 0);
  return p;
}

void *__mv_calloc(size_t n, size_t m) {
  void *p = calloc(n, m);
  if (p) __mv_heap_alloc(p, n * m, 0);
  return p;
}

void *__mv_realloc(void *old, size_t n) {
  void *p = realloc(old, n);
  if (p || n == 0) __mv_heap_alloc(p, n, old);
  return p;
}

void __mv_free(void *p) {
  if (p) __mv_heap_free(p);
  free(p);
}

char *__mv_strdup(const char *s) {
  char *p = strdup(s);
  if (p) __mv_heap_alloc(p, strlen(s) + 1, 0);
  return p;
}

char *__mv_strndup(const char *s, size_t n) {
  char *p = strndup(s, n);
  if (p) __mv_heap_alloc(p, strnlen(s, n) + 1, 0);
  return p;
}
#endif
`;
