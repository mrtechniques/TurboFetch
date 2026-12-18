import asyncio

from turbofetch_core.ipc_server import LocalIPCServer


def main() -> None:
    server = LocalIPCServer()
    asyncio.run(server.serve_forever())


if __name__ == "__main__":
    main()
