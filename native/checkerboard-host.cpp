// Runs one checkers engine made for CheckerBoard, for Plyhouse (src/main/checkerboard.ts).
//
// Such an engine (KingsRow, Cake, GuiNN, ...) is no program but a library: a .dll on Windows, a
// .dylib on macOS, a .so on Linux. It has the function getmove() and usually enginecommand(), see
// "CB API reference" of CheckerBoard. This program loads one engine and passes on what Plyhouse
// says over standard input and output. A crash of the engine then ends this program, not Plyhouse.
// It knows no rules of the game: Plyhouse works out which move the engine made. On Windows it keeps
// the engine from saving its settings, so that CheckerBoard and other copies don't get them.
//
//   checkerboard-host <engine>
//
// First it prints `ready`, or `error <why>` and ends. Then it reads one command per line:
//
//   cmd <text>       enginecommand(<text>). Answers `reply <0|1> <text>`, 1 if the engine knows it.
//   go <b|w> <seconds> <info> <board>
//                    getmove() for Black or White, with CheckerBoard's `info` flags. While the engine
//                    thinks, `info <text>` is what it says about its search, whenever that changes.
//                    `done <result> <board> <from> <to> <captured>` ends it: getmove()'s own result,
//                    the board it returned and the squares of its CBmove.
//   stop             Asks the engine to move now.
//   quit             Ends the program at once. The end of the input does so after the last command.
//
// A board is 32 letters for the squares 1 to 32: b and w for men, B and W for kings, a dot for an
// empty square. <captured> is a list such as 14,23 or `-`. Texts have `\n` for a new line and `\\`
// for a backslash.

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
// After windows.h:
#include <fcntl.h>
#include <io.h>
#include <shellapi.h>
#else
#include <dlfcn.h>
#include <fcntl.h>
#include <unistd.h>
#endif

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <filesystem>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#ifndef _WIN32
#define WINAPI
#endif

namespace {

// CheckerBoard's interface (its cb_interface.h).
constexpr int WHITE = 1, BLACK = 2, MAN = 4, KING = 8;
struct Coor {
    int x, y;
};
struct CBmove {
    int jumps, newpiece, oldpiece;
    Coor from, to, path[12], del[12];
    int delpiece[12];
};
using GetMove = int(WINAPI*)(int board[8][8], int color, double maxtime, char* str, int* playnow, int info,
                             int moreinfo, CBmove* move);
using EngineCommand = int(WINAPI*)(const char* command, char* reply);

constexpr auto POLL = std::chrono::milliseconds(50);
// CheckerBoard promises 1024 characters for a text. Some engines write more.
constexpr std::size_t TEXT = 8192;

FILE* input = nullptr;
FILE* output = nullptr;
std::mutex outputMutex;

void say(const std::string& line) {
    std::lock_guard lock(outputMutex);
    std::fputs(line.c_str(), output);
    std::fputc('\n', output);
    std::fflush(output);
}

std::string escape(const char* text) {
    std::string escaped;
    for (; *text; ++text) {
        if (*text == '\n') escaped += "\\n";
        else if (*text == '\\') escaped += "\\\\";
        else if (*text != '\r') escaped += *text;
    }
    return escaped;
}

#ifdef _WIN32
// The empty registry key that stands in for the user's settings, once there is one.
HKEY settingsKey = nullptr;

std::wstring settingsPath() { return L"Software\\Plyhouse\\Engine " + std::to_wstring(GetCurrentProcessId()); }
#endif

[[noreturn]] void leave(int code) {
    // Without waiting for the engine, which may still be thinking.
    std::fflush(output);
#ifdef _WIN32
    if (settingsKey) {
        RegOverridePredefKey(HKEY_CURRENT_USER, nullptr);
        RegCloseKey(settingsKey);
        RegDeleteTreeW(HKEY_CURRENT_USER, settingsPath().c_str());
        // Unless another engine still has its key in there.
        RegDeleteKeyW(HKEY_CURRENT_USER, L"Software\\Plyhouse");
    }
    TerminateProcess(GetCurrentProcess(), UINT(code));
#endif
    std::_Exit(code);
}

// ---- Commands -------------------------------------------------------------------------------------

int playnow = 0;  // The engine watches it: "move now".
bool stopping = false;
std::mutex queueMutex;
std::condition_variable queued;
std::deque<std::string> commands;

std::atomic<bool> reading = false;

bool readLine(std::string& line) {
    line.clear();
    for (int letter; (letter = std::getc(input)) != EOF; line += char(letter))
        if (letter == '\n') return true;
    return !line.empty();
}

void readCommands() {
    reading = true;
    reading.notify_one();
    std::string line;
    while (readLine(line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line == "quit") leave(0);
        std::lock_guard lock(queueMutex);
        if (line == "stop") {
            stopping = true;
            const_cast<volatile int&>(playnow) = 1;
            continue;
        }
        if (line.starts_with("go ")) {
            stopping = false;
            const_cast<volatile int&>(playnow) = 0;
        }
        commands.push_back(line);
        queued.notify_one();
    }
    {
        std::lock_guard lock(queueMutex);
        stopping = true;
        const_cast<volatile int&>(playnow) = 1;
        commands.push_back("quit");
        queued.notify_one();
    }
    // An engine that does not stop would go on for ever.
    std::this_thread::sleep_for(std::chrono::seconds(5));
    leave(0);
}

std::string nextCommand() {
    std::unique_lock lock(queueMutex);
    queued.wait(lock, [] { return !commands.empty(); });
    std::string line = std::move(commands.front());
    commands.pop_front();
    return line;
}

// ---- The board ------------------------------------------------------------------------------------

// CheckerBoard's coordinates of square n, 1 to 32.
Coor coordinates(int n) {
    const int row = (n - 1) / 4;
    return {2 * (3 - (n - 1) % 4) + (row & 1), row};
}

int squareAt(Coor at) {
    if (at.x < 0 || at.x > 7 || at.y < 0 || at.y > 7 || (at.x + at.y) % 2) return 0;
    return 4 * at.y + 4 - at.x / 2;
}

void readBoard(const std::string& text, int board[8][8]) {
    for (int n = 1; n <= 32; ++n) {
        const Coor at = coordinates(n);
        const char letter = n <= int(text.size()) ? text[std::size_t(n - 1)] : '.';
        board[at.x][at.y] = letter == 'b' ? BLACK | MAN
                          : letter == 'B' ? BLACK | KING
                          : letter == 'w' ? WHITE | MAN
                          : letter == 'W' ? WHITE | KING
                                          : 0;
    }
}

std::string writeBoard(const int board[8][8]) {
    std::string text(32, '.');
    for (int n = 1; n <= 32; ++n) {
        const Coor at = coordinates(n);
        const int piece = board[at.x][at.y];
        const char letter = piece & BLACK ? 'b' : piece & WHITE ? 'w' : '.';
        text[std::size_t(n - 1)] = letter != '.' && piece & KING ? char(letter - 'a' + 'A') : letter;
    }
    return text;
}

// ---- The engine -----------------------------------------------------------------------------------

GetMove getmove = nullptr;
EngineCommand enginecommand = nullptr;

// Engines take paths in the system's own encoding, which on Windows is not UTF-8.
std::string native(const std::string& text) {
#ifdef _WIN32
    const int length = MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, nullptr, 0);
    std::wstring wide(std::size_t(length), 0);
    MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, wide.data(), length);
    const int size = WideCharToMultiByte(CP_ACP, 0, wide.c_str(), -1, nullptr, 0, nullptr, nullptr);
    std::string narrow(std::size_t(size), 0);
    WideCharToMultiByte(CP_ACP, 0, wide.c_str(), -1, narrow.data(), size, nullptr, nullptr);
    return narrow.c_str();
#else
    return text;
#endif
}

bool ask(const std::string& text, std::string& answer) {
    std::vector<char> request(std::max<std::size_t>(text.size() + 1, 1024)), reply(TEXT);
    std::memcpy(request.data(), text.c_str(), text.size() + 1);
    const bool known = enginecommand && enginecommand(request.data(), reply.data()) != 0;
    reply.back() = 0;
    answer = reply.data();
    return known;
}

void command(const std::string& line) {
    std::string answer;
    const bool known = ask(native(line), answer);
    say(std::string("reply ") + (known ? "1 " : "0 ") + escape(answer.c_str()));
}

// KingsRow, Cake and GuiNN save every setting they get in the registry, where CheckerBoard and all
// other copies of the engine find it. So the engine first reads what the user has set there. From
// then on this program sees an empty key instead. It is volatile, so Windows lets no engine save
// anything below it: settings then only count in the engine's memory, until it ends.
void protectSettings() {
#ifdef _WIN32
    std::string answer;
    for (const char* name : {"hashsize", "searchthreads", "dbpath", "dbmbytes", "max_dbpieces", "enable_wld", "mtcpath",
                             "enable_mtc", "book", "bookfile", "allscores", "solve"})
        ask(std::string("get ") + name, answer);
    HKEY key = nullptr;
    if (RegCreateKeyExW(HKEY_CURRENT_USER, settingsPath().c_str(), 0, nullptr, REG_OPTION_VOLATILE, KEY_ALL_ACCESS,
                        nullptr, &key, nullptr) != ERROR_SUCCESS)
        return;
    settingsKey = key;
    RegOverridePredefKey(HKEY_CURRENT_USER, key);
#endif
}

// What the engine says about its search. It writes while this reads, so read until it holds still.
std::string status(const char* text) {
    std::vector<char> now(TEXT), before(TEXT);
    std::memcpy(now.data(), text, TEXT - 1);
    for (int tries = 0; tries < 20; ++tries) {
        now.swap(before);
        std::memcpy(now.data(), text, TEXT - 1);
        if (std::strcmp(now.data(), before.data()) == 0) break;
    }
    return escape(now.data());
}

void go(std::istringstream& words) {
    std::string color, position;
    double seconds = 1;
    int info = 0;
    words >> color >> seconds >> info >> position;
    int board[8][8] = {};
    readBoard(position, board);
    CBmove move{};
    static char text[TEXT];
    std::memset(text, 0, sizeof text);

    std::mutex mutex;
    std::condition_variable finished;
    bool done = false;
    std::string last;
    const auto report = [&] {
        std::string now = status(text);
        if (now.empty() || now == last) return;
        say("info " + now);
        last = std::move(now);
    };
    std::thread watcher([&] {
        std::unique_lock lock(mutex);
        while (!finished.wait_for(lock, POLL, [&] { return done; })) {
            report();
            // For an engine that clears the flag when it starts.
            std::lock_guard queue(queueMutex);
            if (stopping) const_cast<volatile int&>(playnow) = 1;
        }
    });
    const int result =
        getmove(board, color == "w" ? WHITE : BLACK, seconds, text, &playnow, info, 0, &move);
    {
        std::lock_guard lock(mutex);
        done = true;
    }
    finished.notify_one();
    watcher.join();
    report();

    std::string captured;
    for (int i = 0; i < std::clamp(move.jumps, 0, 12); ++i)
        captured += (i ? "," : "") + std::to_string(squareAt(move.del[i]));
    say("done " + std::to_string(result) + " " + writeBoard(board) + " " + std::to_string(squareAt(move.from)) + " " +
        std::to_string(squareAt(move.to)) + " " + (captured.empty() ? "-" : captured));
}

// Loads the engine, or says why that is impossible.
std::string load(const std::filesystem::path& file) {
    std::error_code problem;
    // Engines look for their books and databases in the current folder.
    std::filesystem::current_path(file.parent_path(), problem);
#ifdef _WIN32
    // No message boxes for a missing library or a crash.
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
    // The engine's own libraries lie next to it.
    const HMODULE library = LoadLibraryExW(file.c_str(), nullptr,
                                           LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_DEFAULT_DIRS);
    if (!library) {
        const DWORD error = GetLastError();
        if (error == ERROR_MOD_NOT_FOUND)
            return "A file it needs is missing. Keep the engine in the folder it came in.";
        return "Windows cannot load it (error " + std::to_string(error) + ").";
    }
    const auto find = [&](const char* name) { return reinterpret_cast<void*>(GetProcAddress(library, name)); };
#else
    void* library = dlopen(file.c_str(), RTLD_NOW | RTLD_LOCAL);
    if (!library) return dlerror();
    const auto find = [&](const char* name) { return dlsym(library, name); };
#endif
    getmove = reinterpret_cast<GetMove>(find("getmove"));
    enginecommand = reinterpret_cast<EngineCommand>(find("enginecommand"));
    return getmove ? "" : "It is not a CheckerBoard engine.";
}

std::filesystem::path engineFile([[maybe_unused]] int argc, [[maybe_unused]] char** argv) {
#ifdef _WIN32
    // main() gets letters outside of the system's language as question marks.
    int count = 0;
    wchar_t** wide = CommandLineToArgvW(GetCommandLineW(), &count);
    return count > 1 ? std::filesystem::path(wide[1]) : std::filesystem::path();
#else
    return argc > 1 ? std::filesystem::path(argv[1]) : std::filesystem::path();
#endif
}

// Standard input and output are for Plyhouse. The engine finds an empty input, and what it prints goes
// to standard error. On Windows, whoever only asks what the input is waits while somebody reads it,
// and libraries do ask while they load.
void takeStreams() {
#ifdef _WIN32
    const int commandsIn = _dup(0), answersOut = _dup(1), nothing = _open("NUL", _O_RDONLY);
    _dup2(nothing, 0);
    _close(nothing);
    _dup2(2, 1);
    SetStdHandle(STD_INPUT_HANDLE, reinterpret_cast<HANDLE>(_get_osfhandle(0)));
    SetStdHandle(STD_OUTPUT_HANDLE, GetStdHandle(STD_ERROR_HANDLE));
    _setmode(answersOut, _O_BINARY);
    input = _fdopen(commandsIn, "rb");
    output = _fdopen(answersOut, "wb");
#else
    const int commandsIn = dup(STDIN_FILENO), answersOut = dup(STDOUT_FILENO), nothing = open("/dev/null", O_RDONLY);
    dup2(nothing, STDIN_FILENO);
    close(nothing);
    dup2(STDERR_FILENO, STDOUT_FILENO);
    input = fdopen(commandsIn, "r");
    output = fdopen(answersOut, "w");
#endif
}

}  // namespace

int main(int argc, char** argv) {
    takeStreams();
    // Before the engine loads: one that hangs there must still end with Plyhouse.
    std::thread(readCommands).detach();
    reading.wait(false);
    std::filesystem::path file = engineFile(argc, argv);
    // Windows does not find an engine's own libraries for a path with slashes.
    file.make_preferred();
    const std::string problem = file.is_absolute() ? load(file) : "Its path must be absolute.";
    if (!problem.empty()) {
        say("error " + escape(problem.c_str()));
        leave(1);
    }
    protectSettings();
    say("ready");
    for (;;) {
        const std::string line = nextCommand();
        std::istringstream words(line);
        std::string name;
        words >> name;
        if (name == "quit") leave(0);
        else if (name == "cmd") command(line.substr(std::min<std::size_t>(4, line.size())));
        else if (name == "go") go(words);
        else say("error unknown command");
    }
}
