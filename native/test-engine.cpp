// A tiny engine for CheckerBoard, to test Plyhouse's checkerboard-host. It moves the first man that
// can step forward, knows no captures, and thinks until its time is up or it is told to move. On
// Windows it saves its setting for all programs, as real engines do.
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <thread>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#define EXPORT extern "C" __declspec(dllexport)
#else
#define EXPORT extern "C" __attribute__((visibility("default")))
#endif

namespace {
constexpr int WHITE = 1, BLACK = 2, MAN = 4;
int hash = 64;

int number(int x, int y) { return 4 * y + 4 - x / 2; }

// While the library loads: an engine that looks at the input of the program, or hangs there.
const bool loaded = [] {
    if (std::getc(stdin) != EOF) std::abort();
    while (std::getenv("TEST_ENGINE_HANGS")) std::this_thread::sleep_for(std::chrono::milliseconds(100));
    return true;
}();
}  // namespace

EXPORT int enginecommand(const char* command, char* reply) {
    const std::string text = command;
    if (text == "name") std::strcpy(reply, "Test Engine 1.0");
    else if (text == "get gametype") std::strcpy(reply, "21");
    else if (text == "get hashsize") std::snprintf(reply, 16, "%d", hash);
    else if (text.rfind("set hashsize ", 0) == 0) {
        std::sscanf(command, "set hashsize %d", &hash);
#ifdef _WIN32
        RegSetKeyValueW(HKEY_CURRENT_USER, L"Software\\PlyhouseTestEngine", L"hash", REG_DWORD, &hash, sizeof hash);
#endif
    }
    else {
        std::strcpy(reply, "?");
        return 0;
    }
    return 1;
}

EXPORT int getmove(int board[8][8], int color, double maxtime, char* status, int* playnow, int, int, void*) {
    std::puts("An engine may print what it likes.");
    // White is up the board: its men step to a smaller y.
    const int step = color == BLACK ? 1 : -1;
    int count[3] = {};
    for (int x = 0; x < 8; ++x)
        for (int y = 0; y < 8; ++y) ++count[board[x][y] & 3];
    for (int y = 0; y < 8; ++y)
        for (int x = (y & 1); x < 8; x += 2)
            for (int side = 1; side >= -1; side -= 2) {
                const int toX = x + side, toY = y + step;
                if (board[x][y] != (color | MAN) || toX < 0 || toX > 7 || toY < 0 || toY > 7 || board[toX][toY]) continue;
                const auto start = std::chrono::steady_clock::now();
                for (int depth = 1;; ++depth) {
                    const std::chrono::duration<double> spent = std::chrono::steady_clock::now() - start;
                    // Its score is Black's, whoever moves.
                    std::snprintf(status, 1024, "value=%d, depth %d/9, %.1fs, 100 kN/s, pv %d-%d",
                                  100 * (count[BLACK] - count[WHITE]), depth, spent.count(), number(x, y),
                                  number(toX, toY));
                    if (*const_cast<volatile int*>(playnow) || spent.count() >= maxtime) break;
                    std::this_thread::sleep_for(std::chrono::milliseconds(20));
                }
                board[toX][toY] = board[x][y];
                board[x][y] = 0;
                return 3;
            }
    return 3;
}
