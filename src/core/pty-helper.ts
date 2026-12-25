export const PTY_HELPER = String.raw`
import fcntl, os, pty, select, signal, struct, sys, termios, time

class Stop(Exception):
    pass

def stop(_signal, _frame):
    raise Stop()

def resize(fd, columns, rows):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, columns, 0, 0))

def process_table():
    table = {}
    if os.path.isdir("/proc/self"):
        for name in os.listdir("/proc"):
            if not name.isdigit():
                continue
            try:
                with open("/proc/" + name + "/stat") as source:
                    table[int(name)] = int(source.read().rsplit(")", 1)[1].split()[1])
            except (OSError, ValueError, IndexError):
                pass
        return table
    with os.popen("ps -A -o pid= -o ppid=") as listing:
        for line in listing:
            parts = line.split()
            if len(parts) == 2:
                table[int(parts[0])] = int(parts[1])
    return table

def owned(session):
    table = process_table()
    found = set()
    for pid in table:
        try:
            if os.getsid(pid) == session:
                found.add(pid)
        except OSError:
            pass
    grew = True
    while grew:
        grew = False
        for pid, parent in table.items():
            if pid not in found and (parent == os.getpid() or parent in found):
                found.add(pid)
                grew = True
    found.discard(os.getpid())
    return found

def signal_all(pids, number):
    for pid in pids:
        try:
            os.kill(pid, number)
        except OSError:
            pass

def reap(child, status):
    while True:
        try:
            pid, value = os.waitpid(-1, os.WNOHANG)
        except OSError:
            return status
        if pid == 0:
            return status
        if pid == child:
            status = value

def sweep(child, status):
    for number in (signal.SIGHUP, signal.SIGTERM, signal.SIGCONT):
        signal_all(owned(child), number)
    limit = time.time() + 0.25
    while time.time() < limit:
        status = reap(child, status)
        if not owned(child):
            return status
        time.sleep(0.02)
    for _ in range(3):
        signal_all(owned(child), signal.SIGKILL)
        time.sleep(0.02)
        status = reap(child, status)
    return status

def exit_code(status):
    if status is None:
        return 129
    if os.WIFSIGNALED(status):
        return 128 + os.WTERMSIG(status)
    return os.WEXITSTATUS(status)

def run_child(command, columns, rows):
    try:
        resize(0, columns, rows)
        modes = termios.tcgetattr(0)
        modes[0] |= 0x4000
        termios.tcsetattr(0, termios.TCSANOW, modes)
    except (OSError, termios.error):
        pass
    for name in ("SIGPIPE", "SIGXFSZ", "SIGTERM", "SIGHUP", "SIGINT", "SIGCHLD"):
        signal.signal(getattr(signal, name), signal.SIG_DFL)
    os.closerange(3, 256)
    try:
        os.execvp(command[0], command)
    except OSError as error:
        os.write(2, (command[0] + ": " + str(error.strerror) + "\r\n").encode())
    os._exit(127)

def write_all(data):
    while data:
        data = data[os.write(1, data):]

def serve(master, wake):
    received = b""
    pending = b""
    while True:
        ready, writable, _ = select.select([0, master, wake], [master] if pending else [], [])
        if master in ready:
            try:
                data = os.read(master, 65536)
            except OSError:
                data = b""
            if not data:
                return
            write_all(data)
        if wake in ready:
            os.read(wake, 512)
            return
        if 0 in ready:
            data = os.read(0, 65536)
            if not data:
                raise Stop()
            received += data
            while len(received) >= 5:
                size = struct.unpack(">I", received[1:5])[0]
                if len(received) < 5 + size:
                    break
                kind, body, received = received[:1], received[5:5 + size], received[5 + size:]
                if kind == b"D":
                    pending += body
                elif kind == b"R" and size == 4:
                    resize(master, *struct.unpack(">HH", body))
                elif kind == b"C":
                    raise Stop()
        if master in writable and pending:
            try:
                pending = pending[os.write(master, pending[:4096]):]
            except BlockingIOError:
                pass
            except OSError:
                pending = b""

def drain(master):
    limit = time.time() + 0.2
    while time.time() < limit:
        if not select.select([master], [], [], 0.03)[0]:
            return
        try:
            data = os.read(master, 65536)
        except OSError:
            return
        if not data:
            return
        write_all(data)

def main():
    columns, rows, command = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3:]
    try:
        import ctypes
        ctypes.CDLL(None).prctl(36, 1, 0, 0, 0)
    except Exception:
        pass
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGHUP, stop)
    signal.signal(signal.SIGINT, stop)
    child, master = pty.fork()
    if child == 0:
        run_child(command, columns, rows)
    status = None
    wake, notify = os.pipe()
    os.set_blocking(notify, False)
    os.set_blocking(master, False)
    signal.set_wakeup_fd(notify, warn_on_full_buffer=False)
    signal.signal(signal.SIGCHLD, lambda _signal, _frame: None)
    try:
        while status is None:
            status = reap(child, status)
            if status is None:
                serve(master, wake)
                if status is None and not select.select([wake], [], [], 0)[0]:
                    status = reap(child, status)
                    if status is None:
                        time.sleep(0.01)
        drain(master)
    except (Stop, BrokenPipeError):
        pass
    for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
        signal.signal(number, signal.SIG_IGN)
    status = sweep(child, status)
    os._exit(exit_code(status))

main()
`;
