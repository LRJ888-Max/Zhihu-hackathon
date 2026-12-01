"""Check whether one public mail domain responds on the web."""
import http.client
import ipaddress
import re
import socket
import ssl
from socket import create_connection, getaddrinfo

_DOMAIN = re.compile(r'(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}', re.ASCII)


def check_domain(domain):
    if not isinstance(domain, str) or not _DOMAIN.fullmatch(domain):
        raise ValueError('请提供有效的企业邮箱域名')
    try:
        addresses = getaddrinfo(domain, 443, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        return 'unreachable' if exc.errno == socket.EAI_NONAME else 'unknown'
    targets = list(dict.fromkeys(row[4][0] for row in addresses))
    if not targets:
        return 'unknown'
    for target in targets:
        ip = ipaddress.ip_address(target)
        if not ip.is_global or ip.is_multicast:
            return 'unknown'
    uncertain = False
    for target in targets[:3]:
        for port in (443, 80):
            client = http.client.HTTPConnection(domain, port, timeout=1.5)
            try:
                client.sock = create_connection((target, port), timeout=1.5)
                if port == 443:
                    client.sock = ssl.create_default_context().wrap_socket(client.sock, server_hostname=domain)
                client.request('HEAD', '/')
                # A redirect is already an HTTP response. Never follow it.
                client.getresponse()
                return 'reachable'
            except ConnectionRefusedError:
                continue
            except (OSError, http.client.HTTPException):
                uncertain = True
            finally:
                client.close()
    return 'unknown' if uncertain or len(targets) > 3 else 'unreachable'
