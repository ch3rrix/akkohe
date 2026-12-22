import argparse
import json
import os
import sys
import tempfile
import webbrowser

from .server import make_server
from .service import Service, parse_import


def main():
    p = argparse.ArgumentParser(prog="akkohe", description="Open configurator for the Akko 3061S HE")
    p.add_argument("--port", type=int, default=8361)
    p.add_argument("--no-browser", action="store_true", help="do not open the browser")
    p.add_argument("--demo", action="store_true", help="use a simulated keyboard")
    p.add_argument("--demo-firmware", type=int, default=0x100, help=argparse.SUPPRESS)
    group = p.add_mutually_exclusive_group()
    group.add_argument("--info", action="store_true", help="print keyboard information and exit")
    group.add_argument("--backup", metavar="FILE", help="save a full copy of the settings and exit")
    group.add_argument("--restore", metavar="FILE", help="write a saved copy to the keyboard and exit")
    a = p.parse_args()

    sim = home = None
    if a.demo:
        from .simulator import SimulatedDevice
        sim = SimulatedDevice(version=a.demo_firmware)
        home = os.path.join(tempfile.gettempdir(), "akkohe-demo")  # keep the settings of the real keyboard intact
    service = Service(sim, home)

    if a.info or a.backup or a.restore:
        try:
            service.connect()
            service.start()  # reads the "busy" events
            if a.info:
                print(json.dumps(service.snapshot()["device"], indent=2))
            elif a.backup:
                with open(a.backup, "w", encoding="utf-8") as f:
                    json.dump(service.call("export_backup", {}), f, ensure_ascii=False, indent=1)
                print("Saved to", a.backup)
            else:
                with open(a.restore, "rb") as f:
                    service.call("restore", {"data": parse_import(f.read())})
                print("Restored")
        except (OSError, ValueError) as e:
            sys.exit("Error: %s" % e)
        finally:
            service.stop()
        return

    try:
        server = make_server(service, a.port)
    except OSError as e:
        sys.exit("Cannot listen on port %d: %s" % (a.port, e.strerror))
    service.start()
    url = "http://127.0.0.1:%d/" % server.server_address[1]
    print("akkohe is running at %s  (Ctrl+C to stop)" % url, flush=True)
    if not a.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        service.stop()
        server.server_close()


if __name__ == "__main__":
    main()
